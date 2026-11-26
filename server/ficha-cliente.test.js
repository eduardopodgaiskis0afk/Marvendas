import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente, definirVencimento } from './test-utils.js';

// U5: resumo da ficha do cliente (GET /api/clientes/:id/ficha). Status e contagens usam a MESMA regra do dashboard
// (situacaoDoCliente); os serviços e o histórico de cada um já vêm de /contratacoes e não se misturam entre serviços.
const AGORA = new Date('2026-11-20T15:00:00Z'); // hoje = 2026-11-20 em São Paulo
const SVC = (extra = {}) => ({ nomeServico: 'Yoga', valorCentavos: 8000, inicio: '2026-11-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10, ...extra });

async function cenario() {
  const s = await subir(() => AGORA);
  const admin = await s.novoUsuario('ana@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  return { s, admin, plano };
}
const ficha = (u, id) => u('GET', `/api/clientes/${id}/ficha`);

test('ficha: nome, WhatsApp, serviços (vivos e total), status e próximo vencimento; cada status da regra do dashboard', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678', telas: 2 });
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Musculação', valorCentavos: 10000, primeiroVencimento: '2026-12-10' }));
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Dança', valorCentavos: 5000, primeiroVencimento: '2026-12-05', diaFixo: 5 }));
    const cancel = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Antigo', primeiroVencimento: '2026-12-02', diaFixo: 2 }))).corpo;
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE id = ?").run(cancel.id);
    const r = await ficha(admin, c.id);
    assert.equal(r.status, 200);
    assert.deepEqual({ ...r.corpo }, {
      id: c.id, nome: 'Cláudia', contato: '+5511912345678', telas: 2, notificacoes: true, status: 'ATIVO',
      servicos: { ativos: 2, total: 4 }, proximoVencimento: '2026-12-05',
    });
    // estados do cliente (mesma regra do cartão do dashboard)
    const com = async (venc) => { const x = await criarCliente(admin, plano, { nome: `V ${venc}` }); definirVencimento(s, x.id, venc); return (await ficha(admin, x.id)).corpo; };
    assert.equal((await com('2026-11-19')).status, 'INADIMPLENTE');
    assert.equal((await com('2026-11-20')).status, 'EXPIRA_HOJE');
    assert.equal((await com('2026-11-21')).status, 'ATIVO');
    const sem = await criarCliente(admin, plano, { nome: 'Sem serviço' });
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ?").run(sem.id);
    const fs = (await ficha(admin, sem.id)).corpo;
    assert.deepEqual([fs.status, fs.servicos, fs.proximoVencimento, fs.contato], ['SEM_SERVICO', { ativos: 0, total: 1 }, null, null]);
  } finally { s.fechar(); }
});

test('ficha: o status do cliente bate com o do dashboard (mesma função), para todos os clientes', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const ids = [];
    for (const [i, venc] of ['2026-11-01', '2026-11-20', '2026-12-31', '2026-11-19'].entries()) { const x = await criarCliente(admin, plano, { nome: `Cli ${i}` }); definirVencimento(s, x.id, venc); ids.push(x.id); }
    const dash = (await admin('GET', '/api/dashboard')).corpo.contadores;
    const fichas = await Promise.all(ids.map(async (id) => (await ficha(admin, id)).corpo.status));
    assert.equal(fichas.filter((x) => x === 'INADIMPLENTE').length, dash.inadimplentes);
    assert.equal(fichas.filter((x) => x === 'EXPIRA_HOJE').length, dash.expiramHoje);
    assert.equal(fichas.filter((x) => x === 'ATIVO' || x === 'EXPIRA_HOJE').length, dash.ativos);
  } finally { s.fechar(); }
});

test('ficha: cliente de outra empresa, removido ou id inválido = 404; sem login = 401; operador pode ver (sem dinheiro na ficha)', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
    const outro = await s.novoUsuario('bia@b.com');
    const planoB = await novoProduto(outro, { nome: 'B', valorCentavos: 100, diasValidade: 30 });
    const cb = await criarCliente(outro, planoB, { nome: 'Da Bia' });
    assert.equal((await ficha(admin, cb.id)).status, 404, 'cliente de outra empresa');
    assert.equal((await ficha(outro, c.id)).status, 404);
    for (const id of ['abc', '0', '9999999', '1;DROP']) assert.equal((await ficha(admin, id)).status, 404, id);
    s.db.prepare('UPDATE clientes SET excluido_em = ? WHERE id = ?').run(AGORA.toISOString(), c.id);
    assert.equal((await ficha(admin, c.id)).status, 404, 'removido');
    assert.equal((await fetch(`${s.base}/api/clientes/${cb.id}/ficha`)).status, 401);
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    const x = await criarCliente(admin, plano, { nome: 'Rita' });
    const r = await ficha(op, x.id);
    assert.equal(r.status, 200);
    assert.ok(!/valor|centavos|receita/i.test(Object.keys(r.corpo).join()), 'a ficha não traz dinheiro');
  } finally { s.fechar(); }
});

test('serviços do cliente não se misturam: cada um traz o próprio valor, vencimento, recorrência e histórico', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
    const m = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Musculação', valorCentavos: 10000, primeiroVencimento: '2026-12-10', diaFixo: 10 }))).corpo;
    const y = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Yoga', valorCentavos: 8000, primeiroVencimento: '2026-12-20', diaFixo: 20 }))).corpo;
    const d = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Dança', valorCentavos: 5000, primeiroVencimento: '2026-12-01', modalidade: 'INTERVALO_DIAS', diaFixo: undefined, intervalo: 15 }))).corpo;
    const lista = (await admin('GET', `/api/clientes/${c.id}/contratacoes`)).corpo;
    const por = Object.fromEntries(lista.map((k) => [k.nomeServico, k]));
    assert.deepEqual([por['Musculação'].valorCentavos, por['Musculação'].proximoVencimento, por['Musculação'].modalidade, por['Musculação'].diaFixo], [10000, '2026-12-10', 'DATA_FIXA_MENSAL', 10]);
    assert.deepEqual([por['Yoga'].valorCentavos, por['Yoga'].proximoVencimento, por['Yoga'].diaFixo], [8000, '2026-12-20', 20]);
    assert.deepEqual([por['Dança'].valorCentavos, por['Dança'].modalidade, por['Dança'].intervalo], [5000, 'INTERVALO_DIAS', 15]);
    // histórico e cobranças de um serviço nunca trazem os outros
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, produto_id, valor_centavos, vencimento_ref, estado) SELECT owner_id, cliente_id, id, produto_id, 10000, '2026-12-10', 'PENDENTE' FROM contratacoes WHERE id = ?").run(m.id);
    const cm = (await admin('GET', `/api/contratacoes/${m.id}/cobrancas`)).corpo;
    const cy = (await admin('GET', `/api/contratacoes/${y.id}/cobrancas`)).corpo;
    assert.deepEqual([cm.length, cy.length, cm[0].valorCentavos], [1, 0, 10000]);
    const hm = (await admin('GET', `/api/contratacoes/${m.id}/historico`)).corpo;
    assert.ok(hm.every((h) => h.contratacaoId === undefined || h.contratacaoId === m.id));
    void d;
  } finally { s.fechar(); }
});

test('cobranças do serviço: pagoEm sempre é um instante válido (pagamento do sistema em ISO e formato do SQLite)', async () => {
  const { instanteUtc } = await import('./services/contratacao-edicao.js');
  assert.equal(instanteUtc('2026-11-26T18:05:20.123Z'), '2026-11-26T18:05:20.123Z');
  assert.equal(instanteUtc('2026-11-26 18:05:20'), '2026-11-26T18:05:20.000Z');
  assert.equal(instanteUtc('2026-11-26T15:05:20-03:00'), '2026-11-26T18:05:20.000Z');
  for (const ruim of [null, undefined, '', 'lixo', '2026-13-99 99:99:99']) assert.equal(instanteUtc(ruim), null, String(ruim));
  const { s, admin, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
    const k = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Musculação', primeiroVencimento: '2026-12-10' }))).corpo;
    const pg = await admin('POST', `/api/contratacoes/${k.id}/pagamento`, { versao: k.versao });
    assert.equal(pg.status, 200, JSON.stringify(pg.corpo));
    const cobs = (await admin('GET', `/api/contratacoes/${k.id}/cobrancas`)).corpo;
    const paga = cobs.find((x) => x.estado === 'PAGA');
    assert.ok(paga, 'há cobrança paga');
    assert.ok(!Number.isNaN(Date.parse(paga.pagoEm)), `pagoEm válido (${paga.pagoEm})`);
    assert.equal(paga.pagoEm, AGORA.toISOString());
    const hist = (await admin('GET', `/api/contratacoes/${k.id}/historico`)).corpo;
    const ren = hist.filter((h) => h.acao === 'RENOVADA');
    assert.equal(ren.length, 1);
    assert.deepEqual([ren[0].antes, ren[0].depois], ['2026-12-10', '2027-01-10']);
  } finally { s.fechar(); }
});
