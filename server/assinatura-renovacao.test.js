import test from 'node:test';
import assert from 'node:assert/strict';
import { subir } from './test-utils.js';
import { abrirBanco } from './db.js';
import { MIGRACOES } from './bancos.js';
import { criarBancoFake } from './lib/bank/fake.js';
import { criarPlano } from './lib/planos-sistema.js';
import { alterarStatus } from './lib/contas.js';
import { novoVencimento, limparRenovacoes } from './lib/renovacao.js';

// T22: renovação da assinatura pelo comprador logado. A partir do vencimento se vigente; de hoje se vencida; duplo clique = uma
// cobrança; idempotente; só a própria conta; conta desativada ainda alcança a renovação (e só ela).
const SEGREDO = 'segredo-de-teste-do-webhook-0123456789';
const PRO = { nome: 'Profissional', precoCentavos: 9900, duracaoQtd: 1, duracaoUnidade: 'MESES', limiteClientes: 50 };
const PLUS = { nome: 'Plus', precoCentavos: 19900, duracaoQtd: 90, duracaoUnidade: 'DIAS', limiteClientes: 200, ordem: 2 };

async function ambiente() {
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  const banco = criarBancoFake({ segredo: SEGREDO });
  const relogio = { agora: new Date('2026-12-01T15:00:00Z') };
  const app = await subir(() => relogio.agora, { plataforma, banco, bancoSimulado: true });
  const pro = criarPlano(plataforma, PRO, relogio.agora);
  const plus = criarPlano(plataforma, PLUS, relogio.agora);
  const u = await app.novoUsuario('dono@loja.com');
  const contaId = app.db.prepare("SELECT id FROM usuarios WHERE email = 'dono@loja.com'").get().id;
  plataforma.prepare('UPDATE contas SET plano_nome = ?, valor_centavos = 9900, duracao_dias = 30, vence_em = ? WHERE id = ?').run('Profissional', '2026-12-20', contaId);
  plataforma.prepare('UPDATE uso_conta SET limite = 50 WHERE conta_id = ?').run(contaId);
  const conta = () => plataforma.prepare('SELECT status, vence_em, plano_nome, valor_centavos, duracao_dias FROM contas WHERE id = ?').get(contaId);
  const limite = () => plataforma.prepare('SELECT limite FROM uso_conta WHERE conta_id = ?').get(contaId).limite;
  const pagar = (pedidoId, corpo = {}) => u('POST', `/api/assinatura/pedidos/${pedidoId}/simular-pagamento`, corpo);
  return { app, plataforma, banco, relogio, pro, plus, u, contaId, conta, limite, pagar, fechar: () => app.fechar() };
}

test('só o admin da própria conta: operador 403; lista mostra conta, planos pagos e histórico; /api/conta traz vencimento', async () => {
  const a = await ambiente();
  try {
    await a.u('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@loja.com', senha: 'senha-operador-1' });
    const op = await a.app.entrar('caio@loja.com', 'senha-operador-1');
    assert.equal((await op('GET', '/api/assinatura')).status, 403);
    assert.equal((await op('POST', '/api/assinatura/renovar', { planoId: a.pro.id })).status, 403);
    criarPlano(a.plataforma, { nome: 'Grátis', precoCentavos: 0, duracaoQtd: 1, duracaoUnidade: 'MESES' }, a.relogio.agora);
    const r = (await a.u('GET', '/api/assinatura')).corpo;
    assert.deepEqual(r.conta, { planoNome: 'Profissional', valorCentavos: 9900, duracaoDias: 30, venceEm: '2026-12-20' });
    assert.deepEqual(r.planos.map((p) => p.nome), ['Profissional', 'Plus'], 'plano gratuito não aparece para renovar');
    assert.deepEqual(r.historico, []);
    assert.equal(r.online, true);
    const c = (await a.u('GET', '/api/conta')).corpo;
    assert.deepEqual([c.planoNome, c.venceEm, c.status], ['Profissional', '2026-12-20', 'ATIVO']);
  } finally { a.fechar(); }
});

test('regra de datas: vigente soma a partir do vencimento; vencida soma a partir de hoje (fim de mês/ano e bissexto)', () => {
  const hoje = new Date('2026-12-01T15:00:00Z');
  assert.equal(novoVencimento('2026-12-20', 30, hoje), '2027-01-19');
  assert.equal(novoVencimento('2026-12-01', 30, hoje), '2026-12-31', 'vence hoje = de hoje');
  assert.equal(novoVencimento('2026-11-30', 30, hoje), '2026-12-31', 'vencida');
  assert.equal(novoVencimento(null, 30, hoje), '2026-12-31', 'sem vencimento');
  assert.equal(novoVencimento('2027-12-31', 1, hoje), '2028-01-01');
  assert.equal(novoVencimento('2028-02-28', 1, new Date('2028-01-10T12:00:00Z')), '2028-02-29');
  assert.equal(novoVencimento('2028-02-28', 2, new Date('2028-01-10T12:00:00Z')), '2028-03-01');
  // 02:00 UTC ainda é o dia anterior em São Paulo
  assert.equal(novoVencimento('2026-12-01', 10, new Date('2026-12-02T02:00:00Z')), '2026-12-11');
});

test('renovar com assinatura vigente: soma a partir do vencimento; duplo clique = UMA cobrança; pagamento repetido = UMA renovação', async () => {
  const a = await ambiente();
  try {
    a.plataforma.prepare('UPDATE uso_conta SET limite = 70 WHERE conta_id = ?').run(a.contaId); // limite combinado com o suporte
    const [r1, r2] = await Promise.all([a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id }), a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id })]);
    assert.deepEqual([r1.status, r2.status].sort(), [200, 201]);
    assert.equal(r1.corpo.pedido.id, r2.corpo.pedido.id);
    assert.equal(r1.corpo.pix.copiaECola, r2.corpo.pix.copiaECola);
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM pedidos_renovacao').get().n, 1);
    assert.equal(r1.corpo.pix.valorCentavos, 9900);
    const id = r1.corpo.pedido.id;
    assert.equal((await a.u('GET', `/api/assinatura/pedidos/${id}`)).corpo.estado, 'AGUARDANDO');
    // o pagamento chega 3 vezes (mesmo evento) e por outro evento do mesmo pedido
    const ev = { eventoId: 'ren-evt-1' };
    await Promise.all([a.pagar(id, ev), a.pagar(id, ev), a.pagar(id, ev)]);
    await a.pagar(id, { eventoId: 'ren-evt-2' });
    assert.deepEqual({ ...a.conta() }, { status: 'ATIVO', vence_em: '2027-01-19', plano_nome: 'Profissional', valor_centavos: 9900, duracao_dias: 30 });
    assert.deepEqual((await a.u('GET', `/api/assinatura/pedidos/${id}`)).corpo, { estado: 'PAGO', venceEmDepois: '2027-01-19' });
    assert.equal(a.limite(), 70, 'mesmo plano mantém o limite que a conta já tem (não volta ao do plano)');
    assert.equal(a.plataforma.prepare("SELECT count(*) n FROM audit_log WHERE acao = 'renovacao_paga'").get().n, 1);
    // histórico
    const h = (await a.u('GET', '/api/assinatura')).corpo.historico;
    assert.equal(h.length, 1);
    assert.deepEqual([h[0].origem, h[0].planoNome, h[0].valorCentavos, h[0].periodoDias, h[0].venceEmDepois, h[0].estado], ['PIX', 'Profissional', 9900, 30, '2027-01-19', 'PAGO']);
    // nova renovação depois de paga cria OUTRA cobrança
    const r3 = await a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id });
    assert.equal(r3.status, 201);
    assert.notEqual(r3.corpo.pedido.id, id);
  } finally { a.fechar(); }
});

test('assinatura vencida e DESATIVADA: alcança só a renovação; pago, volta a ATIVO a partir de HOJE e o app libera sozinho', async () => {
  const a = await ambiente();
  try {
    a.plataforma.prepare('UPDATE contas SET vence_em = ? WHERE id = ?').run('2026-11-10', a.contaId);
    alterarStatus(a.plataforma, { contaId: a.contaId, para: 'DESATIVADO', motivo: 'vencida', agora: a.relogio.agora });
    assert.equal((await a.u('GET', '/api/clientes')).status, 402, 'bloqueada para o resto');
    assert.equal((await a.u('GET', '/api/assinatura')).status, 200, 'mas alcança a renovação');
    const r = await a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id });
    assert.equal(r.status, 201);
    assert.equal((await a.u('GET', '/api/clientes')).status, 402, 'ainda bloqueada até pagar');
    await a.pagar(r.corpo.pedido.id);
    assert.deepEqual({ ...a.conta() }, { status: 'ATIVO', vence_em: '2026-12-31', plano_nome: 'Profissional', valor_centavos: 9900, duracao_dias: 30 });
    assert.equal((await a.u('GET', '/api/clientes')).status, 200, 'liberada imediatamente');
    assert.equal(a.plataforma.prepare("SELECT count(*) n FROM audit_log WHERE acao = 'conta_status' OR detalhe LIKE '%renovação%'").get().n >= 1, true);
  } finally { a.fechar(); }
});

test('trocar de plano na renovação leva o limite do plano novo; preço e duração vêm do servidor, nunca do corpo', async () => {
  const a = await ambiente();
  try {
    const r = await a.u('POST', '/api/assinatura/renovar', { planoId: a.plus.id, precoCentavos: 1, duracaoDias: 1, valorCentavos: 1 });
    assert.equal(r.corpo.pix.valorCentavos, 19900);
    const ped = a.plataforma.prepare('SELECT preco_centavos, duracao_dias, limite_clientes FROM pedidos_renovacao').get();
    assert.deepEqual({ ...ped }, { preco_centavos: 19900, duracao_dias: 90, limite_clientes: 200 });
    await a.pagar(r.corpo.pedido.id);
    assert.deepEqual({ ...a.conta() }, { status: 'ATIVO', vence_em: '2027-03-20', plano_nome: 'Plus', valor_centavos: 19900, duracao_dias: 90 });
    assert.equal(a.limite(), 200);
    // mudar o plano no sistema depois não altera o que já foi pago
    a.plataforma.prepare('UPDATE planos_sistema SET preco_centavos = 5 WHERE id = ?').run(a.plus.id);
    assert.equal(a.plataforma.prepare('SELECT preco_centavos FROM pedidos_renovacao').get().preco_centavos, 19900);
  } finally { a.fechar(); }
});

test('valor errado ou pagamento tardio: revisão manual, conta NÃO muda; plano inválido/inativo recusado', async () => {
  const a = await ambiente();
  try {
    const antes = { ...a.conta() };
    const r = await a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id });
    const id = r.corpo.pedido.id;
    assert.equal((await a.pagar(id, { valorCentavos: 9899 })).corpo.resultado, 'revisao');
    assert.deepEqual({ ...a.conta() }, antes);
    assert.deepEqual((await a.u('GET', `/api/assinatura/pedidos/${id}`)).corpo, { estado: 'EM_ANALISE', venceEmDepois: null });
    assert.equal((await a.u('GET', '/api/assinatura')).corpo.historico[0].estado, 'EM_ANALISE');
    // pedido expirado: depois do prazo, o pagamento vai para revisão
    const r2 = await a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id });
    a.relogio.agora = new Date('2026-12-02T15:00:01Z');
    assert.equal((await a.u('GET', `/api/assinatura/pedidos/${r2.corpo.pedido.id}`)).corpo.estado, 'EXPIRADO');
    assert.equal((await a.pagar(r2.corpo.pedido.id)).corpo.resultado, 'revisao');
    assert.deepEqual({ ...a.conta() }, antes);
    assert.equal(a.plataforma.prepare("SELECT count(*) n FROM audit_log WHERE acao = 'renovacao_em_revisao'").get().n, 2);
    // planos inválidos
    const gratis = criarPlano(a.plataforma, { nome: 'Grátis', precoCentavos: 0, duracaoQtd: 1, duracaoUnidade: 'MESES' }, a.relogio.agora);
    assert.equal((await a.u('POST', '/api/assinatura/renovar', { planoId: gratis.id })).status, 409, 'plano gratuito não renova online');
    for (const planoId of [undefined, 0, '1', 9999]) assert.ok([400, 404].includes((await a.u('POST', '/api/assinatura/renovar', { planoId })).status), String(planoId));
    a.plataforma.prepare('UPDATE planos_sistema SET ativo = 0 WHERE id = ?').run(a.pro.id);
    assert.equal((await a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id })).status, 404);
  } finally { a.fechar(); }
});

test('isolamento: pedido de OUTRA conta é 404 (ver e pagar); cada conta vê só o próprio histórico', async () => {
  const a = await ambiente();
  try {
    const outro = await a.app.novoUsuario('outro@loja.com');
    const r = await a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id });
    const id = r.corpo.pedido.id;
    assert.equal((await outro('GET', `/api/assinatura/pedidos/${id}`)).status, 404);
    assert.equal((await outro('POST', `/api/assinatura/pedidos/${id}/simular-pagamento`, {})).status, 404);
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_renovacao WHERE id = ?').get(id).estado, 'AGUARDANDO');
    await a.pagar(id);
    assert.deepEqual((await outro('GET', '/api/assinatura')).corpo.historico, []);
    assert.equal((await a.u('GET', '/api/assinatura')).corpo.historico.length, 1);
    assert.equal((await outro('GET', '/api/assinatura/pedidos/abc')).status, 404);
    // pagamento manual lançado pelo suporte aparece no histórico da conta certa
    a.plataforma.prepare("INSERT INTO pagamentos_manuais (chave, payload_hash, conta_id, valor_centavos, referencia_dias, recebido_em, motivo, criado_em) VALUES ('chave-manual-1', ?, ?, 5000, 30, '2026-11-01', 'Pix direto', '2026-11-01T10:00:00Z')").run('a'.repeat(64), a.contaId);
    const h = (await a.u('GET', '/api/assinatura')).corpo.historico;
    assert.deepEqual(h.map((x) => x.origem), ['PIX', 'MANUAL']);
    assert.deepEqual((await outro('GET', '/api/assinatura')).corpo.historico, []);
    assert.ok(!JSON.stringify(h).includes('Pix direto'), 'o motivo interno do suporte não vai para o comprador');
  } finally { a.fechar(); }
});

test('webhook REAL assinado também renova (mesma regra) e a limpeza expira renovações pendentes', async () => {
  const a = await ambiente();
  try {
    const r = await a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id });
    const ped = a.plataforma.prepare('SELECT id_externo FROM pedidos_renovacao').get();
    const bruto = JSON.stringify({ eventoId: 'ren-web-1', idExterno: ped.id_externo, valorCentavos: 9900 });
    const w = await fetch(`${a.app.base}/api/checkout/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-assinatura': a.banco.assinar(Buffer.from(bruto)) }, body: bruto });
    assert.equal(w.status, 200);
    assert.equal(a.conta().vence_em, '2027-01-19');
    assert.equal((await a.u('GET', `/api/assinatura/pedidos/${r.corpo.pedido.id}`)).corpo.estado, 'PAGO');
    const r2 = await a.u('POST', '/api/assinatura/renovar', { planoId: a.plus.id });
    a.relogio.agora = new Date('2026-12-05T00:00:00Z');
    assert.equal(limparRenovacoes(a.plataforma, a.relogio.agora), 1);
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_renovacao WHERE id = ?').get(r2.corpo.pedido.id).estado, 'EXPIRADO');
  } finally { a.fechar(); }
});

test('sem banco configurado: renovar responde 503, mas a consulta continua e a conta de uso próprio (ponte) não renova', async () => {
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  const app = await subir(undefined, { plataforma });
  try {
    const u = await app.novoUsuario('semb@loja.com');
    assert.equal((await u('POST', '/api/assinatura/renovar', { planoId: 1 })).status, 503);
    const g = await u('GET', '/api/assinatura');
    assert.equal(g.status, 200);
    assert.equal(g.corpo.online, false);
  } finally { app.fechar(); }
});

test('erro inesperado na renovação não consome o evento; conta desativada volta a ATIVO na mesma transação', async () => {
  const a = await ambiente();
  try {
    alterarStatus(a.plataforma, { contaId: a.contaId, para: 'DESATIVADO', motivo: 'vencida', agora: a.relogio.agora });
    const r = await a.u('POST', '/api/assinatura/renovar', { planoId: a.pro.id });
    a.plataforma.exec("CREATE TRIGGER falha_teste BEFORE UPDATE OF vence_em ON contas BEGIN SELECT RAISE(ABORT, 'banco ocupado'); END");
    await assert.rejects(a.pagar(r.corpo.pedido.id).then((x) => { if (x.status >= 500) throw new Error('500'); return x; }));
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM eventos_pagamento').get().n, 0, 'evento desfeito');
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_renovacao').get().estado, 'AGUARDANDO', 'nada ficou pela metade');
    assert.equal(a.conta().status, 'DESATIVADO');
    a.plataforma.exec('DROP TRIGGER falha_teste');
    assert.equal((await a.pagar(r.corpo.pedido.id)).corpo.resultado, 'pago');
    assert.equal(a.conta().status, 'ATIVO');
  } finally { a.fechar(); }
});
