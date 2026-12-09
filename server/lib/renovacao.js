import { ErroConta } from './contas.js';
import { PEDIDO_VALIDADE_HORAS } from './checkout.js';

// Renovação da assinatura pelo comprador logado (T22). Regras:
//  - o plano e o preço vêm do servidor (plano ativo da vitrine), nunca do corpo;
//  - vence_em novo = (vencimento atual se ainda vigente, senão hoje) + duração do plano: renovar cedo não perde dias;
//  - duplo clique = a MESMA cobrança em aberto (índice único por conta+plano);
//  - o pagamento chega pelo mesmo webhook assinado, é idempotente e valor divergente vai para revisão manual;
//  - paga a renovação, a conta volta a ATIVO (se estava desativada, pendente ou temporária); nada foi apagado enquanto isso.
const HORA_MS = 3_600_000;
const hojeSP = (agora) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
const somarDias = (data, dias) => { const [a, m, d] = data.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10); };
export const novoVencimento = (venceEm, dias, agora) => { const hoje = hojeSP(agora); return somarDias(venceEm && venceEm > hoje ? venceEm : hoje, dias); };

const paraApi = (p) => ({
  id: p.id, planoNome: p.plano_nome, valorCentavos: p.preco_centavos, duracaoDias: p.duracao_dias, estado: p.estado === 'REVISAO_MANUAL' ? 'EM_ANALISE' : p.estado,
  criadoEm: p.criado_em, expiraEm: p.expira_em, pagoEm: p.pago_em, venceEmDepois: p.vence_em_depois,
});

export async function criarRenovacao(plataforma, banco, contaId, planoId, agora = new Date(), { pagador = null } = {}) {
  if (!Number.isSafeInteger(planoId) || planoId < 1) throw new ErroConta('Escolha um plano.');
  const plano = plataforma.prepare('SELECT * FROM planos_sistema WHERE id = ? AND ativo = 1 AND vitrine = 1').get(planoId);
  if (!plano) throw new ErroConta('Este plano não está disponível.', 404);
  if (plano.preco_centavos < 1) throw new ErroConta('Este plano não é renovado online. Fale com o suporte.', 409);
  const t = agora.toISOString();
  plataforma.prepare("UPDATE pedidos_renovacao SET estado = 'EXPIRADO' WHERE conta_id = ? AND estado = 'AGUARDANDO' AND expira_em <= ?").run(contaId, t);
  const aberto = plataforma.prepare("SELECT * FROM pedidos_renovacao WHERE conta_id = ? AND estado = 'AGUARDANDO' AND COALESCE(plano_id, 0) = ?").get(contaId, plano.id);
  if (aberto) return { ...paraApi(aberto), copiaECola: aberto.copia_e_cola, repetido: true };
  const dias = plano.duracao_unidade === 'MESES' ? plano.duracao_qtd * 30 : plano.duracao_qtd;
  const cobranca = await banco.criarCobranca({ valorCentavos: plano.preco_centavos, pagador, descricao: `Renovação do plano ${plano.nome}`, referencia: `lm7r-${contaId}-${Date.now().toString(36)}` });
  const id = Number(plataforma.prepare(
    `INSERT INTO pedidos_renovacao (conta_id, id_externo, copia_e_cola, plano_id, plano_nome, preco_centavos, duracao_dias, limite_clientes, criado_em, expira_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(contaId, cobranca.idExterno, cobranca.copiaECola, plano.id, plano.nome, plano.preco_centavos, dias, plano.limite_clientes, t, new Date(agora.getTime() + PEDIDO_VALIDADE_HORAS * HORA_MS).toISOString()).lastInsertRowid);
  const p = plataforma.prepare('SELECT * FROM pedidos_renovacao WHERE id = ?').get(id);
  return { ...paraApi(p), copiaECola: p.copia_e_cola, repetido: false };
}

// Pedido da PRÓPRIA conta (de outra conta = null, igual a inexistente).
export function pedidoDaConta(plataforma, contaId, id, agora = new Date()) {
  const p = Number.isSafeInteger(id) ? plataforma.prepare('SELECT * FROM pedidos_renovacao WHERE id = ? AND conta_id = ?').get(id, contaId) : null;
  if (!p) return null;
  const x = paraApi(p);
  if (x.estado === 'AGUARDANDO' && p.expira_em <= agora.toISOString()) x.estado = 'EXPIRADO';
  return x;
}

// Histórico da conta: renovações pelo sistema + pagamentos manuais lançados pelo suporte. Só desta conta.
export function historicoDaConta(plataforma, contaId) {
  const ren = plataforma.prepare("SELECT * FROM pedidos_renovacao WHERE conta_id = ? AND estado IN ('PAGO', 'REVISAO_MANUAL') ORDER BY id DESC LIMIT 100").all(contaId)
    .map((p) => ({ origem: 'PIX', em: p.pago_em ?? p.criado_em, planoNome: p.plano_nome, valorCentavos: p.valor_pago_centavos ?? p.preco_centavos, periodoDias: p.duracao_dias, venceEmDepois: p.vence_em_depois, estado: p.estado === 'REVISAO_MANUAL' ? 'EM_ANALISE' : 'PAGO' }));
  const man = plataforma.prepare('SELECT valor_centavos, referencia_dias, criado_em FROM pagamentos_manuais WHERE conta_id = ? ORDER BY id DESC LIMIT 100').all(contaId)
    .map((p) => ({ origem: 'MANUAL', em: p.criado_em, planoNome: null, valorCentavos: p.valor_centavos, periodoDias: p.referencia_dias, venceEmDepois: null, estado: 'PAGO' }));
  return [...ren, ...man].sort((a, b) => (a.em < b.em ? 1 : a.em > b.em ? -1 : 0));
}

function revisar(plataforma, p, motivo, valor, agora) {
  plataforma.prepare("UPDATE pedidos_renovacao SET estado = 'REVISAO_MANUAL', motivo_revisao = ?, valor_pago_centavos = ? WHERE id = ? AND estado IN ('AGUARDANDO', 'EXPIRADO')").run(motivo, valor, p.id);
  plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)').run(agora.toISOString(), 'sistema', 'renovacao_em_revisao', p.conta_id, `renovação ${p.id}: ${motivo}`);
}

// Webhook já VERIFICADO. Idempotente por eventoId (mesma tabela de eventos da compra).
export function processarRenovacao(plataforma, evento, opcoes = {}) {
  const agora = opcoes.agora ?? new Date();
  const novo = plataforma.prepare('INSERT OR IGNORE INTO eventos_pagamento (evento_id, id_externo, valor_centavos, recebido_em) VALUES (?, ?, ?, ?)').run(evento.eventoId, evento.idExterno, evento.valorCentavos, agora.toISOString());
  if (Number(novo.changes) !== 1) return { resultado: 'repetido' };
  try { return aplicarRenovacao(plataforma, evento, agora); } catch (e) {
    // erro inesperado (ex.: banco ocupado): o evento NÃO pode ficar marcado como consumido, senão a reentrega do banco seria ignorada
    plataforma.prepare('DELETE FROM eventos_pagamento WHERE evento_id = ?').run(evento.eventoId);
    throw e;
  }
}

function aplicarRenovacao(plataforma, evento, agora) {
  const p = plataforma.prepare('SELECT * FROM pedidos_renovacao WHERE id_externo = ?').get(evento.idExterno);
  if (p?.estado === 'PAGO') plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)').run(agora.toISOString(), 'sistema', 'pagamento_duplicado', p.conta_id, `renovação ${p.id}: novo evento para pedido já pago`);
  if (!p || p.estado === 'PAGO' || p.estado === 'REVISAO_MANUAL') return { resultado: 'ignorado' };
  if (evento.valorCentavos !== p.preco_centavos) { revisar(plataforma, p, 'valor pago diferente do pedido', evento.valorCentavos, agora); return { resultado: 'revisao' }; }
  if (p.estado === 'EXPIRADO' || p.expira_em <= agora.toISOString()) { revisar(plataforma, p, 'pago depois de o pedido expirar', evento.valorCentavos, agora); return { resultado: 'revisao' }; }
  const conta = plataforma.prepare('SELECT id, status, vence_em, plano_nome FROM contas WHERE id = ?').get(p.conta_id);
  if (!conta) { revisar(plataforma, p, 'conta não encontrada', evento.valorCentavos, agora); return { resultado: 'revisao' }; }
  const vence = novoVencimento(conta.vence_em, p.duracao_dias, agora);
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const r = plataforma.prepare("UPDATE pedidos_renovacao SET estado = 'PAGO', valor_pago_centavos = ?, pago_em = ?, vence_em_antes = ?, vence_em_depois = ? WHERE id = ? AND estado = 'AGUARDANDO'").run(evento.valorCentavos, agora.toISOString(), conta.vence_em, vence, p.id);
    if (Number(r.changes) !== 1) { plataforma.exec('ROLLBACK'); return { resultado: 'ignorado' }; }
    plataforma.prepare('UPDATE contas SET vence_em = ?, valor_centavos = ?, duracao_dias = ?, plano_nome = ? WHERE id = ?').run(vence, p.preco_centavos, p.duracao_dias, p.plano_nome, conta.id);
    if (conta.plano_nome !== p.plano_nome) plataforma.prepare('UPDATE uso_conta SET limite = ?, atualizado_em = ? WHERE conta_id = ?').run(p.limite_clientes, agora.toISOString(), conta.id); // plano novo traz o limite dele
    plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)').run(agora.toISOString(), 'sistema', 'renovacao_paga', conta.id, `renovação ${p.id}: vence ${vence}`);
    if (conta.status !== 'ATIVO') { // volta a ATIVO na MESMA transação (o gatilho do banco confere a transição)
      plataforma.prepare('UPDATE contas SET status = ?, temporario_ate = NULL, status_alterado_em = ? WHERE id = ?').run('ATIVO', agora.toISOString(), conta.id);
      plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)').run(agora.toISOString(), 'sistema', 'status_alterado', conta.id, `${conta.status}→ATIVO: renovação ${p.id} paga`);
    }
    plataforma.exec('COMMIT');
  } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
  return { resultado: 'pago', venceEm: vence };
}

export function limparRenovacoes(plataforma, agora = new Date()) {
  return Number(plataforma.prepare("UPDATE pedidos_renovacao SET estado = 'EXPIRADO' WHERE estado = 'AGUARDANDO' AND expira_em <= ?").run(agora.toISOString()).changes);
}
