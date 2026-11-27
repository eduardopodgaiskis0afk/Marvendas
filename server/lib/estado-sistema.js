import { lerConfig } from './config-conta.js';
import { lerConexao } from './whatsapp/conexao.js';
import { cienciaVigente } from './whatsapp/risco.js';
import { pausaDe } from './whatsapp/saude.js';
import { publicarServico } from './plataforma.js';

// O7: estado REAL do sistema para a empresa (api-app) e a publicação de metadados por conta para o Super ADM (worker).
// Nada aqui é estimado: cada item vem de uma leitura do banco no momento do pedido.
export const AUTOMACAO_ATIVA_ATE_MS = 3 * 60 * 1000;
const DIA_MS = 24 * 3600 * 1000;

function contadores(db, dono, agora) {
  const desde = new Date(agora.getTime() - DIA_MS).toISOString();
  const um = (sql, ...a) => db.prepare(sql).get(...a).n;
  return {
    pendentes: um("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'PENDENTE'", dono),
    enviadas24h: um("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'ENVIADA' AND enviada_em >= ?", dono, desde),
    falhas24h: um("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'FALHOU' AND criada_em >= ?", dono, desde),
    bloqueadas24h: um("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'BLOQUEADA' AND criada_em >= ?", dono, desde),
    agendadas: um("SELECT COUNT(*) AS n FROM mensagens_agendadas WHERE owner_id = ? AND estado = 'AGENDADA'", dono),
    agendadasComProblema: um("SELECT COUNT(*) AS n FROM mensagens_agendadas WHERE owner_id = ? AND estado IN ('FALHOU', 'BLOQUEADA') AND processada_em >= ?", dono, desde),
  };
}

function pagamentoPronto(cfg, credencial, automaticoDisponivel) {
  return cfg.metodo_pagamento === 'AUTOMATICO' ? credencial && automaticoDisponivel : cfg.chave_pix !== null;
}

// Pendências: o que falta (ou está errado) para o sistema cobrar e avisar sozinho. Função pura (testável) sobre o estado.
export function pendenciasDoEstado(e) {
  const p = [];
  const add = (codigo, nivel, texto, onde) => p.push({ codigo, nivel, texto, onde });
  if (!e.empresa.nome) add('SEM_NOME_EMPRESA', 'erro', 'Informe o nome da empresa: ele aparece em toda mensagem.', '/configuracoes');
  if (!e.empresa.whatsapp) add('SEM_WHATSAPP_EMPRESA', 'alerta', 'Informe o WhatsApp da empresa (recebe a mensagem de teste).', '/configuracoes');
  if (!e.pagamento.pronto) add('PAGAMENTO_NAO_PRONTO', 'erro', e.pagamento.metodo === 'AUTOMATICO' ? 'O pagamento automático não está pronto: as mensagens levam o link, mas o Pix não pode ser gerado.' : 'Falta a chave Pix: as mensagens saem sem forma de pagamento.', '/configuracoes');
  if (e.whatsapp.bloqueio?.contaBloqueada) add('BLOQUEADO_PLATAFORMA', 'erro', `O WhatsApp desta conta foi bloqueado pela plataforma. Motivo: ${e.whatsapp.bloqueio.contaBloqueada.motivo}`, '/whatsapp');
  if (e.whatsapp.bloqueio?.pausaGlobal) add('PAUSA_GLOBAL', 'alerta', 'Os envios estão pausados pela plataforma no momento.', '/whatsapp');
  if (!e.whatsapp.configurado) add('WHATSAPP_NAO_CONFIGURADO', 'erro', 'O WhatsApp não está configurado: nenhuma mensagem sai.', '/whatsapp');
  else if (!e.whatsapp.conectado) add('WHATSAPP_DESCONECTADO', 'erro', e.whatsapp.quedaEm ? 'O WhatsApp caiu e precisa ser conectado de novo.' : 'O WhatsApp não está conectado.', '/whatsapp');
  else {
    if (e.whatsapp.precisaCiencia) add('SEM_CIENCIA', 'erro', 'Registre a ciência do aviso de risco para poder ligar os envios.', '/whatsapp');
    if (!e.whatsapp.ligado) add('ENVIOS_DESLIGADOS', 'alerta', 'Os envios estão desligados: nada sai até você ligar.', '/whatsapp');
  }
  if (e.whatsapp.filaPausada) add('FILA_PAUSADA', 'erro', 'A fila foi pausada automaticamente por muitas falhas. Veja a saúde do WhatsApp e retome.', '/whatsapp');
  if (!e.automacao.ativa) add('AUTOMACAO_PARADA', 'erro', e.automacao.ultimaVerificacao ? 'A automação não dá sinal há alguns minutos: os avisos automáticos estão parados.' : 'A automação ainda não rodou: os avisos automáticos não estão saindo.', null);
  if (e.mensagens.falhas24h > 0) add('FALHAS_RECENTES', 'alerta', `${e.mensagens.falhas24h} mensage${e.mensagens.falhas24h === 1 ? 'm falhou' : 'ns falharam'} nas últimas 24 horas.`, '/mensagens');
  if (e.mensagens.agendadasComProblema > 0) add('AGENDADAS_COM_PROBLEMA', 'alerta', `${e.mensagens.agendadasComProblema} envio${e.mensagens.agendadasComProblema === 1 ? ' agendado não saiu' : 's agendados não saíram'} nas últimas 24 horas.`, '/mensagens');
  return p;
}

export function estadoDaEmpresa(db, { dono, agora = new Date(), provedores = {}, cofre = null, bloqueio = () => null, automaticoDisponivel = false }) {
  const cfg = lerConfig(db, dono);
  const c = lerConexao(db, dono);
  const p = provedores[c.provedor];
  const b = db.prepare('SELECT em, ultimo_erro, erro_em FROM automacao_heartbeat WHERE id = 1').get() ?? null;
  const idade = b ? agora.getTime() - Date.parse(b.em) : null;
  const credencial = cofre ? cofre.status(dono).find((x) => x.tipo === 'pagamento_token')?.configurado === true : false;
  const estado = {
    verificadoEm: agora.toISOString(),
    banco: { ok: db.prepare('SELECT 1 AS ok').get().ok === 1 },
    empresa: { nome: cfg.nome_empresa ?? null, whatsapp: cfg.whatsapp_empresa ? true : false },
    pagamento: { metodo: cfg.metodo_pagamento, pronto: pagamentoPronto(cfg, credencial, automaticoDisponivel), automaticoDisponivel },
    whatsapp: {
      configurado: Boolean(p),
      provedor: p ? p.rotulo : null,
      conectado: Boolean(p) && c.estado === 'CONECTADO',
      ligado: Boolean(p) && c.ligado === 1,
      precisaCiencia: Boolean(p?.riscoBanimento) && !cienciaVigente(c),
      quedaEm: c.queda_em,
      filaPausada: Boolean(pausaDe(db, dono)),
      bloqueio: bloqueio(dono),
    },
    automacao: { ativa: idade !== null && idade <= AUTOMACAO_ATIVA_ATE_MS, ultimaVerificacao: b?.em ?? null, segundosDesdeVerificacao: idade === null ? null : Math.max(0, Math.round(idade / 1000)), ultimoErro: b?.ultimo_erro ?? null, erroEm: b?.erro_em ?? null },
    mensagens: contadores(db, dono, agora),
  };
  return { ...estado, pendencias: pendenciasDoEstado(estado) };
}

// Worker: publica, para o Super ADM, os metadados de cada conta (sim/não e números) e o próprio batimento.
export function publicarEstadoDasContas(privado, plataforma, { agora = new Date(), provedores = {}, cofre = null } = {}) {
  const iso = agora.toISOString();
  plataforma.prepare(`INSERT INTO sistema_batimento (processo, em) VALUES ('worker', ?) ON CONFLICT(processo) DO UPDATE SET em = excluded.em`).run(iso);
  const contas = plataforma.prepare('SELECT id FROM contas').all();
  for (const { id } of contas) {
    if (!privado.prepare('SELECT 1 FROM usuarios WHERE id = ?').get(id)) continue;
    const cfg = lerConfig(privado, id);
    const c = lerConexao(privado, id);
    const credencial = cofre ? cofre.status(id).find((x) => x.tipo === 'pagamento_token')?.configurado === true : false;
    plataforma.prepare('INSERT OR IGNORE INTO status_servicos (conta_id, atualizado_em) VALUES (?, ?)').run(id, iso);
    publicarServico(plataforma, id, 'whatsapp_conectado', Boolean(provedores[c.provedor]) && c.estado === 'CONECTADO' ? 1 : 0, agora);
    publicarServico(plataforma, id, 'pagamento_configurado', cfg.metodo_pagamento === 'AUTOMATICO' ? (credencial ? 1 : 0) : (cfg.chave_pix ? 1 : 0), agora);
    const n = contadores(privado, id, agora);
    plataforma.prepare(`INSERT INTO envios_conta (conta_id, enviadas_24h, falhas_24h, bloqueadas_24h, agendadas, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(conta_id) DO UPDATE SET enviadas_24h = excluded.enviadas_24h, falhas_24h = excluded.falhas_24h, bloqueadas_24h = excluded.bloqueadas_24h, agendadas = excluded.agendadas, atualizado_em = excluded.atualizado_em`)
      .run(id, n.enviadas24h, n.falhas24h, n.bloqueadas24h, n.agendadas, iso);
  }
  return contas.length;
}
