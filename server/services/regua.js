import crypto from 'node:crypto';
import { textoDoPagamento } from '../lib/pagamento-empresa.js';
import { diferencaDias, hoje } from '../lib/datas.js';
import { lerConfig } from '../lib/config-conta.js';
import { ativarAgendadas } from '../lib/contratacoes.js';
import { lerContato } from '../lib/protecao-dados.js';
import { renderizar, resolverTemplate, rotuloFinalidade } from '../lib/templates.js';
import { avaliarEnvio } from '../lib/whatsapp/conexao.js';
import { atualizarRampa, avaliarDisjuntor, avisosNoDia, consumirFicha, esperaDoBackoff, MAX_AVISOS_POR_DESTINATARIO_DIA, situacaoRampa } from '../lib/whatsapp/saude.js';
import { cobrancasDevidas, gerarCobrancasDevidas, sincronizarCobrancas } from './cobranca-ciclo.js';
import { dadosDaMensagem } from './mensagens.js';

// Régua de cobrança (T35b). Roda de tempos em tempos (worker) e é IDEMPOTENTE: calcula tudo do ESTADO atual (serviço, cobrança,
// cliente), nunca de uma fila antiga. Em cada passada, por empresa:
//   1) ativa serviços agendados, põe as cobranças em dia com o serviço e cria as que já deviam existir;
//   2) para cada cobrança pendente de serviço ativo, vê em que etapa da régua o vencimento está HOJE e, se ainda não saiu,
//      envia UM aviso (o da etapa mais recente; etapas que ficaram para trás não são enviadas de uma vez);
//   3) confirma por mensagem os pagamentos das últimas 24 h.
// Cada aviso vale por (cobrança, etapa, vencimento): mudar o vencimento reprograma; cobrança paga, serviço suspenso/cancelado ou
// cliente removido não geram aviso. O envio passa pelas guardas NO INSTANTE do envio. A fila guarda só o hash do texto.
export const JANELA = Object.freeze({ inicio: 8, fim: 20 }); // só envia entre 8h e 20h no fuso da empresa
export const LIMITE_POR_EXECUCAO = 30;
export const MAX_FALHAS = 3;
const ATRASO_MAXIMO_EXTRA = 7;   // passou da última etapa há mais que isso: aviso velho demais, não envia
const PENDENTE_EXPIRA_MS = 10 * 60 * 1000;
const CONFIRMACAO_JANELA_MS = 24 * 60 * 60 * 1000;
const lista = (t) => { try { const v = JSON.parse(t); return Array.isArray(v) ? v : []; } catch { return []; } };
const horaLocal = (agora, fuso) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: fuso, hour: '2-digit', hourCycle: 'h23' }).format(agora));

// Etapas do serviço em ordem: dias antes (posição negativa), no dia (0) e dias depois (positiva).
export function etapasDe(k) {
  const e = [];
  for (const n of lista(k.aviso_antes)) e.push({ pos: -n, finalidade: `dias_futuro_${n}` });
  if (k.aviso_no_vencimento === 1) e.push({ pos: 0, finalidade: 'vencimento_hoje' });
  for (const n of lista(k.aviso_apos)) e.push({ pos: n, finalidade: `dias_atraso_${n}` });
  return e.sort((a, b) => a.pos - b.pos);
}

// A etapa que vale HOJE: a mais recente já alcançada. null = ainda cedo, ou velha demais para avisar.
export function etapaAtual(k, vencimento, hojeData) {
  const etapas = etapasDe(k);
  if (etapas.length === 0) return null;
  const t = diferencaDias(vencimento, hojeData); // positivo = depois do vencimento
  const alcancadas = etapas.filter((e) => e.pos <= t);
  if (alcancadas.length === 0) return null;
  if (t > etapas[etapas.length - 1].pos + ATRASO_MAXIMO_EXTRA) return null;
  return alcancadas[alcancadas.length - 1];
}

export function registrarBatimento(db, { agora, duracaoMs, erro = null }) {
  const em = agora.toISOString();
  db.prepare(
    `INSERT INTO automacao_heartbeat (id, em, duracao_ms, ciclos, ultimo_erro, erro_em) VALUES (1, ?, ?, 1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET em = excluded.em, duracao_ms = excluded.duracao_ms, ciclos = ciclos + 1,
       ultimo_erro = COALESCE(excluded.ultimo_erro, ultimo_erro), erro_em = CASE WHEN excluded.ultimo_erro IS NULL THEN erro_em ELSE excluded.erro_em END`
  ).run(em, duracaoMs, erro ? String(erro).slice(0, 200) : null, erro ? em : null);
}
export const lerBatimento = (db) => db.prepare('SELECT em, duracao_ms, ciclos, ultimo_erro, erro_em FROM automacao_heartbeat WHERE id = 1').get() ?? null;

// Ritmo e proteção (T36): balde de fichas com jitter, rampa de número novo, 1 aviso por destinatário a cada 24 h, backoff por aviso e
// disjuntor (pausa por taxa de falha). `dormir` espaça os envios reais (1–3 s, só em provedor com risco); `aleatorio` sorteia o jitter.
const dormirReal = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
export function criarRegua(db, { provedores, cripto, relogio = () => new Date(), dormir = dormirReal, aleatorio = Math.random, appUrl = 'http://localhost:5173' }) {
  const donosSql = db.prepare("SELECT DISTINCT owner_id FROM cobrancas WHERE estado IN ('PENDENTE', 'PAGA') AND (? IS NULL OR owner_id = ?)");
  const pendentes = db.prepare(
    `SELECT b.id AS cobranca_id, b.cliente_id, b.contratacao_id, b.valor_centavos, b.vencimento_ref, k.nome_servico, k.produto_id, k.aviso_antes, k.aviso_no_vencimento, k.aviso_apos, k.proximo_vencimento
       FROM cobrancas b JOIN contratacoes k ON k.id = b.contratacao_id JOIN clientes c ON c.id = b.cliente_id
      WHERE b.owner_id = ? AND b.estado = 'PENDENTE' AND k.status = 'ATIVA' AND b.vencimento_ref = k.proximo_vencimento
        AND c.excluido_em IS NULL AND c.anonimizado_em IS NULL
      ORDER BY b.vencimento_ref, b.id`
  );
  const pagas = db.prepare(
    `SELECT b.id AS cobranca_id, b.cliente_id, b.contratacao_id, b.valor_centavos, b.vencimento_ref, k.nome_servico, k.produto_id, k.proximo_vencimento
       FROM cobrancas b JOIN contratacoes k ON k.id = b.contratacao_id JOIN clientes c ON c.id = b.cliente_id
      WHERE b.owner_id = ? AND b.estado = 'PAGA' AND b.pago_em >= ? AND c.excluido_em IS NULL AND c.anonimizado_em IS NULL
      ORDER BY b.id`
  );
  const cliente = db.prepare('SELECT * FROM clientes WHERE id = ? AND owner_id = ?');
  const plano = db.prepare('SELECT id, nome, imagem_arquivo_id FROM produtos WHERE id = ? AND owner_id = ?');
  const jaSaiu = db.prepare("SELECT 1 FROM mensagens_outbox WHERE cobranca_id = ? AND tipo = ? AND finalidade = ? AND vencimento_ref = ? AND estado IN ('PENDENTE', 'ENVIADA')");
  const falhas = db.prepare("SELECT COUNT(*) AS n, MAX(criada_em) AS ultima FROM mensagens_outbox WHERE cobranca_id = ? AND tipo = ? AND finalidade = ? AND vencimento_ref = ? AND estado = 'FALHOU' AND reprocessada_em IS NULL"); // O6: falha reprocessada pelo admin não conta
  const inserir = db.prepare(
    `INSERT INTO mensagens_outbox (owner_id, cliente_id, contratacao_id, cobranca_id, tipo, finalidade, template_id, template_versao, hash_texto, com_imagem, estado, criada_em, vencimento_ref)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?)`
  );
  const concluir = db.prepare('UPDATE mensagens_outbox SET estado = ?, motivo = ?, enviada_em = ?, imagem_enviada = ?, provedor_id = ? WHERE id = ? AND estado = \'PENDENTE\'');
  const expirar = db.prepare("UPDATE mensagens_outbox SET estado = 'FALHOU', motivo = 'EXPIRADA' WHERE estado = 'PENDENTE' AND criada_em < ?");

  async function processarDono(dono, { enviar, ignorarJanela, agora }) {
    const cfg = lerConfig(db, dono);
    const hojeData = hoje(agora, cfg.fuso);
    const hora = horaLocal(agora, cfg.fuso);
    if (enviar) avaliarDisjuntor(db, dono, agora); // pode abrir o disjuntor ANTES de qualquer envio desta passada
    const geral = avaliarEnvio(db, provedores, dono);
    const risco = geral.ok ? geral.provedor.riscoBanimento === true : false;
    if (enviar && geral.ok && risco) atualizarRampa(db, dono, agora);
    const rampa = geral.ok ? situacaoRampa(db, dono, agora, risco) : null;
    let pausadoNoMeio = false;
    const foraDaJanela = !ignorarJanela && (hora < JANELA.inicio || hora >= JANELA.fim);
    const r = { planejadas: [], enviadas: [], falhas: 0, bloqueadas: {}, bloqueioGeral: !geral.ok ? geral.motivo : foraDaJanela ? 'FORA_DA_JANELA' : null };
    const bloquear = (m) => { r.bloqueadas[m] = (r.bloqueadas[m] ?? 0) + 1; };

    // candidatos: avisos (etapa de hoje) e confirmações de pagamento recentes
    const itens = [];
    for (const l of pendentes.all(dono)) {
      const etapa = etapaAtual(l, l.vencimento_ref, hojeData);
      if (!etapa) continue;
      if (jaSaiu.get(l.cobranca_id, 'AVISO', etapa.finalidade, l.vencimento_ref)) continue;
      const f = falhas.get(l.cobranca_id, 'AVISO', etapa.finalidade, l.vencimento_ref);
      if (f.n >= MAX_FALHAS) continue;
      itens.push({ tipo: 'AVISO', espera: esperaDoBackoff(f.n, f.ultima), finalidade: etapa.finalidade, l, vencimento: l.vencimento_ref, dias: diferencaDias(hojeData, l.vencimento_ref), data: l.vencimento_ref });
    }
    const desde = new Date(agora.getTime() - CONFIRMACAO_JANELA_MS).toISOString();
    for (const l of pagas.all(dono, desde)) {
      if (jaSaiu.get(l.cobranca_id, 'CONFIRMACAO', 'pagamento_confirmado', l.vencimento_ref)) continue;
      const f = falhas.get(l.cobranca_id, 'CONFIRMACAO', 'pagamento_confirmado', l.vencimento_ref);
      if (f.n >= MAX_FALHAS) continue;
      itens.push({ tipo: 'CONFIRMACAO', espera: esperaDoBackoff(f.n, f.ultima), finalidade: 'pagamento_confirmado', l, vencimento: l.vencimento_ref, dias: null, data: l.proximo_vencimento });
    }

    for (const it of itens) {
      const c = cliente.get(it.l.cliente_id, dono);
      const p = plano.get(it.l.produto_id ?? c.produto_id, dono) ?? null;
      const resumo = { cobrancaId: it.l.cobranca_id, clienteId: c.id, clienteNome: c.nome, servico: it.l.nome_servico, tipo: it.tipo, finalidade: it.finalidade, rotulo: rotuloFinalidade(it.finalidade), vencimento: it.vencimento };
      if (!enviar) { r.planejadas.push(resumo); continue; }

      // ---- guardas no instante do envio ----
      if (!geral.ok) { bloquear(geral.motivo); continue; }
      if (foraDaJanela) { bloquear('FORA_DA_JANELA'); continue; }
      const { contato } = lerContato(cripto, c);
      if (!contato || !contato.startsWith('+')) { bloquear('SEM_WHATSAPP'); continue; }
      if (c.opt_out_whatsapp === 1) { bloquear('OPT_OUT'); continue; }
      if (c.notificacoes === 0) { bloquear('SEM_NOTIFICACOES'); continue; }  // o automático NUNCA passa por cima: só o manual, com confirmação
      if (!cfg.nome_empresa) { bloquear('SEM_EMPRESA'); continue; }
      if (r.enviadas.length >= LIMITE_POR_EXECUCAO) { bloquear('LIMITE_EXECUCAO'); continue; }
      if (pausadoNoMeio) { bloquear('PAUSADO'); continue; }
      if (it.espera > agora.getTime()) { bloquear('BACKOFF'); continue; }                                   // espera crescente depois de falha
      if (risco && rampa.usado + r.enviadas.length >= rampa.limite) { bloquear('RAMPA'); continue; }       // número novo: teto diário
      if (it.tipo === 'AVISO' && avisosNoDia(db, dono, c.id, agora, cfg.fuso) >= MAX_AVISOS_POR_DESTINATARIO_DIA) { bloquear('LIMITE_DESTINATARIO'); continue; }
      if (!consumirFicha(db, dono, agora, aleatorio)) { bloquear('RITMO'); continue; }                    // balde de fichas com jitter

      const modelo = resolverTemplate(db, dono, it.finalidade, p?.id ?? null);
      const ctx = { c, p, cfg, servico: it.l.nome_servico, vencimento: it.data, dias: it.dias, valorCentavos: it.l.valor_centavos, link: textoDoPagamento(db, cripto, { dono, cobrancaId: it.tipo === 'AVISO' ? it.l.cobranca_id : null, base: appUrl }) };
      const texto = renderizar(modelo.conteudo, dadosDaMensagem(ctx), { formatoData: cfg.formato_data });
      const usarImagem = modelo.comImagem && p?.imagem_arquivo_id != null;
      const agoraIso = agora.toISOString();
      let id;
      try {
        id = Number(inserir.run(dono, c.id, it.l.contratacao_id, it.l.cobranca_id, it.tipo, it.finalidade, modelo.id, modelo.versao, crypto.createHash('sha256').update(texto).digest('hex'), usarImagem ? 1 : 0, agoraIso, it.vencimento).lastInsertRowid);
      } catch (e) {
        if (e.errcode === 2067) continue; // outra passada já reservou este aviso: nunca envia duas vezes
        throw e;
      }
      let ok;
      let envio;
      try { envio = await geral.provedor.enviarTexto({ dono, tipo: it.tipo === 'CONFIRMACAO' ? 'CONFIRMACAO' : 'COBRANCA', para: contato, texto, comImagem: usarImagem, imagemArquivoId: usarImagem ? p.imagem_arquivo_id : null, clienteId: c.id }); } catch { envio = null; }
      ok = envio?.ok === true;
      const imagemSaiu = usarImagem && envio?.imagemEnviada !== false; // o provedor diz se a imagem realmente foi junto
      const provedorId = ok && envio.id !== undefined && envio.id !== null ? String(envio.id).slice(0, 100) : null;
      if (ok) { concluir.run('ENVIADA', null, agoraIso, imagemSaiu ? 1 : 0, provedorId, id); r.enviadas.push(resumo); if (risco) await dormir(1000 + Math.floor(aleatorio() * 2000)); } else {
        concluir.run('FALHOU', 'PROVEDOR', null, 0, null, id); r.falhas += 1;
        if (avaliarDisjuntor(db, dono, agora).pausado) { pausadoNoMeio = true; r.bloqueioGeral = 'PAUSADO'; }
      }
    }
    return r;
  }

  return {
    // dono = null: todas as empresas (worker). enviar = false: só mostra o que seria feito, sem mudar nada.
    async executar({ dono = null, enviar = true, ignorarJanela = false } = {}) {
      const agora = relogio();
      const geral = { ativadas: 0, sincronizadas: { canceladas: 0, reapontadas: 0, substituidas: 0 }, geradas: 0 };
      if (enviar) {
        geral.ativadas = ativarAgendadas(db, agora, dono);
        geral.sincronizadas = sincronizarCobrancas(db, dono);
        geral.geradas = gerarCobrancasDevidas(db, agora, dono).criadas;
        expirar.run(new Date(agora.getTime() - PENDENTE_EXPIRA_MS).toISOString());
      }
      if (!enviar) geral.cobrancasACriar = cobrancasDevidas(db, agora, dono);
      const donos = donosSql.all(dono, dono).map((x) => x.owner_id);
      if (dono !== null && !donos.includes(dono)) donos.push(dono);
      const porDono = {};
      for (const d of donos) porDono[d] = await processarDono(d, { enviar, ignorarJanela, agora });
      return { ...geral, porDono };
    },
  };
}
