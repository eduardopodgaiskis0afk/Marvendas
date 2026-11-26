import crypto from 'node:crypto';
import { ErroConta } from './contas.js';
import { criarConvite } from './ativacao.js';

// Venda automática do SaaS (T17): pedido com SNAPSHOT do plano -> cobrança no banco -> webhook assinado -> convite de ativação.
// O comprador nunca recebe senha: ganha um convite (link de uso único) e escolhe a própria. Nada aqui revela se um e-mail já tem
// conta: o pedido nasce igual para qualquer e-mail e, se houver conflito, vai para REVISÃO MANUAL (o dinheiro não se perde).
export const PEDIDO_VALIDADE_HORAS = 24;
export const EXPURGO_DIAS = 7; // pedidos expirados sem pagamento somem depois deste prazo
const HORA_MS = 3_600_000;
const DIA_MS = 86_400_000;
const EMAIL = /^[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']+$/;
const semControle = (t) => ![...t].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
export const hashDoPedido = (t) => crypto.createHash('sha256').update(t).digest('hex');
const hojeSP = (agora) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);

export function lerComprador(corpo) {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) throw new ErroConta('Envie os seus dados.');
  const aceitos = ['planoId', 'nome', 'email', 'whatsapp'];
  const x = Object.keys(corpo).find((k) => !aceitos.includes(k));
  if (x) throw new ErroConta(`Campo não aceito: ${x}.`);
  if (!Number.isSafeInteger(corpo.planoId) || corpo.planoId < 1) throw new ErroConta('Escolha um plano.');
  if (typeof corpo.nome !== 'string' || corpo.nome.trim().length < 2 || corpo.nome.trim().length > 100 || !semControle(corpo.nome)) throw new ErroConta('Informe o seu nome (2 a 100 caracteres).');
  const email = typeof corpo.email === 'string' ? corpo.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL.test(email)) throw new ErroConta('Informe um e-mail válido.');
  const whatsapp = typeof corpo.whatsapp === 'string' ? corpo.whatsapp.replace(/[\s()+-]/g, '') : '';
  if (!/^\d{10,15}$/.test(whatsapp)) throw new ErroConta('Informe o WhatsApp com DDD, só números (10 a 15 dígitos).');
  return { planoId: corpo.planoId, nome: corpo.nome.trim(), email, whatsapp };
}

// O preço, a duração e o limite vêm SEMPRE do servidor (plano ativo e na vitrine), nunca do corpo da requisição.
export function criarPedido(plataforma, banco, corpo, agora = new Date()) {
  const c = lerComprador(corpo);
  const plano = plataforma.prepare('SELECT * FROM planos_sistema WHERE id = ? AND ativo = 1 AND vitrine = 1').get(c.planoId);
  if (!plano) throw new ErroConta('Este plano não está disponível.', 404);
  if (plano.preco_centavos < 1) throw new ErroConta('Este plano não é vendido online. Fale com a gente para contratar.', 409);
  const duracaoDias = plano.duracao_unidade === 'MESES' ? plano.duracao_qtd * 30 : plano.duracao_qtd;
  const token = crypto.randomBytes(24).toString('base64url');
  const cobranca = banco.criarCobranca({ valorCentavos: plano.preco_centavos });
  const expiraEm = new Date(agora.getTime() + PEDIDO_VALIDADE_HORAS * HORA_MS).toISOString();
  const id = Number(plataforma.prepare(
    `INSERT INTO pedidos_checkout (token_hash, id_externo, plano_id, plano_nome, preco_centavos, duracao_dias, limite_clientes, nome, email, whatsapp, criado_em, expira_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(hashDoPedido(token), cobranca.idExterno, plano.id, plano.nome, plano.preco_centavos, duracaoDias, plano.limite_clientes, c.nome, c.email, c.whatsapp, agora.toISOString(), expiraEm).lastInsertRowid);
  return { id, token, copiaECola: cobranca.copiaECola, valorCentavos: plano.preco_centavos, planoNome: plano.nome, expiraEm };
}

const FORMATO_TOKEN = /^[A-Za-z0-9_-]{20,60}$/;
// O que o comprador pode saber do próprio pedido (nada de motivo interno).
export function statusPublico(plataforma, token, agora = new Date()) {
  if (typeof token !== 'string' || !FORMATO_TOKEN.test(token)) return null;
  const p = plataforma.prepare('SELECT estado, expira_em, plano_nome FROM pedidos_checkout WHERE token_hash = ?').get(hashDoPedido(token));
  if (!p) return null;
  const estado = p.estado === 'REVISAO_MANUAL' ? 'EM_ANALISE' : p.estado === 'AGUARDANDO' && p.expira_em <= agora.toISOString() ? 'EXPIRADO' : p.estado;
  return { estado, planoNome: p.plano_nome };
}

// Só para a simulação (teste/desenvolvimento): dados que o "banco" precisa para avisar um pagamento.
export function cobrancaDoPedido(plataforma, token) {
  if (typeof token !== 'string' || !FORMATO_TOKEN.test(token)) return null;
  const p = plataforma.prepare('SELECT id_externo, preco_centavos FROM pedidos_checkout WHERE token_hash = ?').get(hashDoPedido(token));
  return p ? { idExterno: p.id_externo, valorCentavos: p.preco_centavos } : null;
}

function revisar(plataforma, pedido, motivo, valor, agora) {
  plataforma.prepare("UPDATE pedidos_checkout SET estado = 'REVISAO_MANUAL', motivo_revisao = ?, valor_pago_centavos = ? WHERE id = ? AND estado IN ('AGUARDANDO', 'EXPIRADO')").run(motivo, valor, pedido.id);
  plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, NULL, ?)').run(agora.toISOString(), 'sistema', 'pedido_em_revisao', `pedido ${pedido.id}: ${motivo}`);
}

// Webhook do banco já VERIFICADO (assinatura conferida antes). Idempotente por eventoId. Devolve { resultado, convite? }.
// `emailJaTemConta(email)` consulta o privado.db (só existência).
export function processarPagamento(plataforma, evento, { emailJaTemConta, agora = new Date() }) {
  const novo = plataforma.prepare('INSERT OR IGNORE INTO eventos_pagamento (evento_id, id_externo, valor_centavos, recebido_em) VALUES (?, ?, ?, ?)').run(evento.eventoId, evento.idExterno, evento.valorCentavos, agora.toISOString());
  if (Number(novo.changes) !== 1) return { resultado: 'repetido' };
  try { return aplicarPagamento(plataforma, evento, emailJaTemConta, agora); } catch (e) {
    // erro inesperado (ex.: banco ocupado): o evento NÃO pode ficar consumido, senão a reentrega do banco seria ignorada
    plataforma.prepare('DELETE FROM eventos_pagamento WHERE evento_id = ?').run(evento.eventoId);
    throw e;
  }
}

function aplicarPagamento(plataforma, evento, emailJaTemConta, agora) {
  const p = plataforma.prepare('SELECT * FROM pedidos_checkout WHERE id_externo = ?').get(evento.idExterno);
  if (!p) return { resultado: 'ignorado' };
  if (p.estado === 'PAGO' || p.estado === 'REVISAO_MANUAL') {
    if (p.estado === 'PAGO') plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, NULL, ?)').run(agora.toISOString(), 'sistema', 'pagamento_duplicado', `pedido ${p.id}: novo evento para pedido já pago`); // trilha: dinheiro a mais para devolver
    return { resultado: 'ignorado' };
  }
  if (evento.valorCentavos !== p.preco_centavos) { revisar(plataforma, p, 'valor pago diferente do pedido', evento.valorCentavos, agora); return { resultado: 'revisao' }; }
  if (p.estado === 'EXPIRADO' || p.expira_em <= agora.toISOString()) { revisar(plataforma, p, 'pago depois de o pedido expirar', evento.valorCentavos, agora); return { resultado: 'revisao' }; }
  if (emailJaTemConta(p.email)) { revisar(plataforma, p, 'e-mail já possui conta', evento.valorCentavos, agora); return { resultado: 'revisao' }; }
  let convite;
  try {
    convite = criarConvite(plataforma, {
      chave: `pedido-${p.id}`, nome: p.nome, email: p.email,
      plano: { planoNome: p.plano_nome, valorCentavos: p.preco_centavos, duracaoDias: p.duracao_dias, limite: p.limite_clientes },
      pagamento: { valorCentavos: evento.valorCentavos, referenciaDias: p.duracao_dias, recebidoEm: hojeSP(agora) },
      motivo: `Compra pela vitrine (pedido ${p.id})`, agora,
    });
  } catch (e) {
    if (!(e instanceof ErroConta)) throw e;
    revisar(plataforma, p, 'não foi possível criar o convite', evento.valorCentavos, agora);
    return { resultado: 'revisao' };
  }
  const r = plataforma.prepare("UPDATE pedidos_checkout SET estado = 'PAGO', whatsapp = '0000000000', convite_id = ?, valor_pago_centavos = ?, pago_em = ? WHERE id = ? AND estado = 'AGUARDANDO'").run(convite.id, evento.valorCentavos, agora.toISOString(), p.id);
  if (Number(r.changes) !== 1) return { resultado: 'ignorado' };
  plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, NULL, ?)').run(agora.toISOString(), 'sistema', 'pedido_pago', `pedido ${p.id}: convite ${convite.id}`);
  return { resultado: 'pago', convite: { id: convite.id, token: convite.token, nome: p.nome, email: p.email } };
}

// Pendentes sem pagamento viram EXPIRADO; expirados antigos são apagados (não guardam dado pessoal à toa).
export function limparPedidos(plataforma, agora = new Date()) {
  const expirados = Number(plataforma.prepare("UPDATE pedidos_checkout SET estado = 'EXPIRADO' WHERE estado = 'AGUARDANDO' AND expira_em <= ?").run(agora.toISOString()).changes);
  const apagados = Number(plataforma.prepare("DELETE FROM pedidos_checkout WHERE estado = 'EXPIRADO' AND expira_em <= ?").run(new Date(agora.getTime() - EXPURGO_DIAS * DIA_MS).toISOString()).changes);
  return { expirados, apagados };
}
