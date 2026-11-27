import crypto from 'node:crypto';
import { lerConfig } from './config-conta.js';
import { criarEdicaoContratacoes } from '../services/contratacao-edicao.js';

// O5: Pix em dois modos (decisão do dono do sistema).
//   MANUAL     → a mensagem leva a chave Pix da empresa; quem dá baixa é o admin ("Registrar pagamento").
//   AUTOMATICO → a mensagem leva o LINK /p/:token da cobrança. Na página o cliente clica em "Gerar Pix" e o sistema pede o Pix AGORA
//                ao banco da empresa, com o valor exato; reaproveita o Pix ainda válido; o webhook do banco dá baixa uma única vez.
// O banco é um ADAPTADOR (contrato abaixo). Enquanto a documentação da API do banco não chega, NÃO existe adaptador: a página diz com
// clareza que o pagamento automático ainda não está configurado. Nada é simulado. (Nos testes automatizados há um adaptador falso.)
//
// Contrato do adaptador:
//   criarPix({ dono, valorCentavos, idempotencia, descricao, expiraEmSegundos })
//       → { txid, copiaECola, imagemQr?: 'data:image/png;base64,...', expiraEm: ISO }   (lança em erro; mesma idempotencia = mesmo Pix)
//   lerEvento({ dono, corpoBruto, cabecalhos })
//       → { txid, valorCentavos, pagoEm: ISO } | null   (null = assinatura/autenticação inválida; nunca confiar sem conferir)
export const VALIDADE_PIX_S = 30 * 60;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const aadLink = (dono, cobrancaId) => `link-pagamento:${dono}:${cobrancaId}`;

export function validarAdaptadorPix(a) {
  if (a === null || a === undefined) return null;
  for (const f of ['criarPix', 'lerEvento']) if (typeof a[f] !== 'function') throw new Error(`Adaptador de Pix sem "${f}".`);
  return a;
}

export class ErroPagamento extends Error {
  constructor(mensagem, status = 400, codigo = null) { super(mensagem); this.status = status; this.codigo = codigo; }
}

// ── link da cobrança ───────────────────────────────────────────────────────────────────────────────────────────────────────
// Devolve o MESMO link para a mesma cobrança (gera na primeira vez). Só para cobrança PENDENTE.
export function linkDaCobranca(db, cripto, { dono, cobrancaId, base }) {
  const l = db.prepare("SELECT id, link_cifrado FROM cobrancas WHERE id = ? AND owner_id = ? AND estado = 'PENDENTE'").get(cobrancaId, dono);
  if (!l) return null;
  let token = l.link_cifrado ? cripto.decifrar(l.link_cifrado, aadLink(dono, cobrancaId)) : null;
  if (!token) {
    const novo = crypto.randomBytes(32).toString('base64url');
    const r = db.prepare('UPDATE cobrancas SET link_hash = ?, link_cifrado = ? WHERE id = ? AND owner_id = ? AND link_hash IS NULL').run(hash(novo), cripto.cifrar(novo, aadLink(dono, cobrancaId)), cobrancaId, dono);
    token = r.changes ? novo : cripto.decifrar(db.prepare('SELECT link_cifrado FROM cobrancas WHERE id = ?').get(cobrancaId).link_cifrado, aadLink(dono, cobrancaId));
  }
  return `${String(base).replace(/\/+$/, '')}/p/${token}`;
}

export function cobrancaDoToken(db, token) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null;
  return db.prepare('SELECT * FROM cobrancas WHERE link_hash = ?').get(hash(token)) ?? null;
}

// O "link de pagamento" da mensagem, conforme o modo da empresa. Manual: a chave Pix. Automático: o link da cobrança (sem cobrança
// pendente, cai na chave Pix se houver; senão fica vazio e a tela avisa).
export function textoDoPagamento(db, cripto, { dono, cobrancaId, base }) {
  const cfg = lerConfig(db, dono);
  const chave = cfg.chave_pix ? `Chave Pix: ${cfg.chave_pix}` : '';
  if (cfg.metodo_pagamento !== 'AUTOMATICO' || !cobrancaId) return chave;
  return linkDaCobranca(db, cripto, { dono, cobrancaId, base }) ?? chave;
}

// ── página pública ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const primeiroNome = (n) => String(n ?? '').trim().split(/\s+/)[0]?.slice(0, 40) ?? '';

export function criarPagamentoEmpresa(db, { adaptador = null, relogio = () => new Date() } = {}) {
  const banco = validarAdaptadorPix(adaptador);
  const edicao = criarEdicaoContratacoes(db);
  const pixVivo = db.prepare("SELECT * FROM pix_gerados WHERE cobranca_id = ? AND estado IN ('CRIANDO', 'ATIVO')");
  const expirar = db.prepare("UPDATE pix_gerados SET estado = 'EXPIRADO' WHERE id = ? AND estado = 'ATIVO'");
  const tentativas = db.prepare('SELECT COUNT(*) AS n FROM pix_gerados WHERE cobranca_id = ?');

  function vivoValido(cobrancaId) {
    const p = pixVivo.get(cobrancaId);
    if (p?.estado === 'ATIVO' && Date.parse(p.expira_em) <= relogio().getTime() + 60_000) { expirar.run(p.id); return null; } // vence em < 1 min: gera outro
    return p ?? null;
  }
  const pixParaApi = (p) => (p?.estado === 'ATIVO' ? { copiaECola: p.copia_e_cola, imagemQr: p.imagem_qr, expiraEm: p.expira_em, valorCentavos: p.valor_centavos } : null);

  function pagina(token) {
    const b = cobrancaDoToken(db, token);
    if (!b) return null;
    const cfg = lerConfig(db, b.owner_id);
    const c = db.prepare('SELECT nome FROM clientes WHERE id = ? AND owner_id = ?').get(b.cliente_id, b.owner_id);
    const k = b.contratacao_id ? db.prepare('SELECT nome_servico FROM contratacoes WHERE id = ?').get(b.contratacao_id) : null;
    const automatico = cfg.metodo_pagamento === 'AUTOMATICO';
    return {
      empresa: cfg.nome_empresa ?? '',
      cliente: primeiroNome(c?.nome),
      servico: k?.nome_servico ?? '',
      valorCentavos: b.valor_centavos,
      vencimento: b.vencimento_ref,
      estado: b.estado === 'PENDENTE' ? 'PENDENTE' : b.estado === 'PAGA' ? 'PAGA' : 'INDISPONIVEL',
      modo: automatico ? 'AUTOMATICO' : 'MANUAL',
      chavePix: !automatico && b.estado === 'PENDENTE' ? cfg.chave_pix : null,
      automaticoConfigurado: automatico && banco !== null,
      pix: b.estado === 'PENDENTE' && automatico ? pixParaApi(vivoValido(b.id)) : null,
    };
  }

  // "Gerar Pix": reaproveita o Pix válido; senão reserva UM pedido (índice único) e chama o banco com a chave de idempotência dele.
  async function gerarPix(token) {
    const b = cobrancaDoToken(db, token);
    if (!b) throw new ErroPagamento('Link não encontrado.', 404);
    if (b.estado !== 'PENDENTE') throw new ErroPagamento(b.estado === 'PAGA' ? 'Esta cobrança já está paga.' : 'Esta cobrança não está mais disponível para pagamento.', 409);
    const cfg = lerConfig(db, b.owner_id);
    if (cfg.metodo_pagamento !== 'AUTOMATICO') throw new ErroPagamento('Esta empresa recebe por chave Pix: use a chave mostrada na página.', 409);
    if (!banco) throw new ErroPagamento('O pagamento automático desta empresa ainda não está configurado. Fale com a empresa para pagar.', 503, 'NAO_CONFIGURADO');
    if (b.valor_centavos <= 0) throw new ErroPagamento('Esta cobrança não tem valor a pagar.', 409);

    let p = vivoValido(b.id);
    if (p?.estado === 'ATIVO') return pixParaApi(p);
    if (!p) {
      const idempotencia = `c${b.id}t${tentativas.get(b.id).n + 1}${crypto.randomBytes(6).toString('hex')}`;
      try {
        db.prepare("INSERT INTO pix_gerados (owner_id, cobranca_id, idempotencia, estado, valor_centavos, criado_em) VALUES (?, ?, ?, 'CRIANDO', ?, ?)")
          .run(b.owner_id, b.id, idempotencia, b.valor_centavos, relogio().toISOString());
      } catch (e) {
        if (e.errcode !== 2067) throw e; // outro clique reservou ao mesmo tempo: segue com o dele
      }
      p = pixVivo.get(b.id);
      if (p?.estado === 'ATIVO') return pixParaApi(p);
    }
    // CRIANDO: pede ao banco (de novo, com a MESMA chave, se a resposta anterior se perdeu)
    let r;
    try {
      r = await banco.criarPix({ dono: b.owner_id, valorCentavos: p.valor_centavos, idempotencia: p.idempotencia, descricao: `Cobrança ${b.id}`, expiraEmSegundos: VALIDADE_PIX_S });
    } catch {
      throw new ErroPagamento('O banco não respondeu agora. Tente gerar o Pix de novo em instantes.', 502, 'BANCO');
    }
    const ok = r && typeof r.txid === 'string' && r.txid.length >= 1 && r.txid.length <= 100 && typeof r.copiaECola === 'string' && r.copiaECola.length >= 10 && r.copiaECola.length <= 600
      && !Number.isNaN(Date.parse(r.expiraEm)) && (r.imagemQr === undefined || r.imagemQr === null || (typeof r.imagemQr === 'string' && r.imagemQr.startsWith('data:image/png;base64,') && r.imagemQr.length <= 40000));
    if (!ok) {
      db.prepare("UPDATE pix_gerados SET estado = 'FALHOU' WHERE id = ? AND estado = 'CRIANDO'").run(p.id);
      throw new ErroPagamento('O banco respondeu de um jeito inesperado. Tente de novo em instantes.', 502, 'BANCO');
    }
    db.prepare("UPDATE pix_gerados SET estado = 'ATIVO', txid = ?, copia_e_cola = ?, imagem_qr = ?, expira_em = ? WHERE id = ? AND estado = 'CRIANDO'")
      .run(r.txid, r.copiaECola, r.imagemQr ?? null, new Date(r.expiraEm).toISOString(), p.id);
    return pixParaApi(pixVivo.get(b.id) ?? db.prepare('SELECT * FROM pix_gerados WHERE id = ?').get(p.id));
  }

  // Webhook do banco: confere a autenticação pelo ADAPTADOR, acha o Pix pelo txid DESTA empresa e dá baixa UMA vez.
  //   valor igual  → registra o pagamento do serviço (renova pela regra dele) e marca a cobrança com o txid;
  //   valor diferente ou serviço já mudou → cobrança vai para REVISÃO MANUAL e o admin é avisado (nada é renovado sozinho).
  async function receberEvento({ dono, corpoBruto, cabecalhos }) {
    if (!banco) throw new ErroPagamento('O pagamento automático não está configurado.', 503, 'NAO_CONFIGURADO');
    let ev;
    try { ev = await banco.lerEvento({ dono, corpoBruto, cabecalhos }); } catch { ev = null; }
    if (!ev || typeof ev.txid !== 'string' || !Number.isSafeInteger(ev.valorCentavos) || Number.isNaN(Date.parse(ev.pagoEm))) throw new ErroPagamento('Evento não autenticado.', 401);
    const p = db.prepare('SELECT * FROM pix_gerados WHERE txid = ? AND owner_id = ?').get(ev.txid, dono);
    if (!p) return { tratado: 'DESCONHECIDO' };
    const pagoEm = new Date(ev.pagoEm);
    const clamado = db.prepare("UPDATE pix_gerados SET estado = 'PAGO', pago_em = ?, valor_pago_centavos = ? WHERE id = ? AND estado IN ('ATIVO', 'EXPIRADO')").run(pagoEm.toISOString(), ev.valorCentavos, p.id);
    if (clamado.changes === 0) return { tratado: 'REPETIDO' };

    const b = db.prepare('SELECT * FROM cobrancas WHERE id = ?').get(p.cobranca_id);
    const revisao = (tipo) => {
      db.prepare("UPDATE cobrancas SET estado = 'REVISAO_MANUAL', provider_txid = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ? AND estado = 'PENDENTE'").run(ev.txid, b.id);
      db.prepare('INSERT OR IGNORE INTO notificacoes_painel (owner_id, tipo, cliente_id, cobranca_id, dados, criada_em) VALUES (?, ?, ?, ?, ?, ?)')
        .run(dono, tipo, b.cliente_id, b.id, JSON.stringify({ servico: b.contratacao_id ? db.prepare('SELECT nome_servico FROM contratacoes WHERE id = ?').get(b.contratacao_id)?.nome_servico ?? null : null, valorCentavos: ev.valorCentavos, valorCobrado: b.valor_centavos, pagoEm: pagoEm.toISOString(), origem: 'PIX' }), pagoEm.toISOString());
      return { tratado: tipo };
    };
    if (ev.valorCentavos !== b.valor_centavos) return revisao('PAGAMENTO_DIVERGENTE');
    const k = b.contratacao_id ? db.prepare('SELECT id, versao, proximo_vencimento FROM contratacoes WHERE id = ? AND owner_id = ?').get(b.contratacao_id, dono) : null;
    if (b.estado !== 'PENDENTE' || !k || k.proximo_vencimento !== b.vencimento_ref) return revisao('PAGAMENTO_SEM_RENOVACAO');
    // o txid entra ANTES da baixa (cobrança PAGA é imutável no banco)
    db.prepare("UPDATE cobrancas SET provider_txid = ? WHERE id = ? AND estado = 'PENDENTE'").run(ev.txid, b.id);
    const r = edicao.registrarPagamento(dono, k.id, { versao: k.versao }, null, pagoEm);
    if (r?.erro) return revisao('PAGAMENTO_SEM_RENOVACAO');
    return { tratado: 'PAGA', cobrancaId: b.id };
  }

  return { pagina, gerarPix, receberEvento, configurado: banco !== null };
}
