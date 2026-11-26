import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente, definirVencimento } from './test-utils.js';

// Dashboard (T24): cada métrica é definida UMA vez no servidor (services/metricas.js), no fuso de São Paulo.
//   total        clientes não removidos           inadimplentes  vencimento < hoje
//   ativos       sem vencimento ou vencimento >= hoje        expiram hoje  vencimento = hoje
//   recebido     cobranças PAGAS do mês atual     despesas       lançamentos do mês atual
//   lucro real   recebido − despesas              a receber      valor do plano de quem vence até o fim do mês (inclui vencidos)
const AGORA = new Date('2026-11-20T15:00:00Z'); // 12:00 em São Paulo
const relogio = { agora: AGORA };

async function cenario({ agora = AGORA } = {}) {
  relogio.agora = agora;
  const s = await subir(() => relogio.agora);
  const admin = await s.novoUsuario('ana@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const semValidade = await novoProduto(admin, { nome: 'Vitalício', valorCentavos: 9900, diasValidade: null });
  return { s, admin, plano, semValidade };
}
const dash = async (u) => (await u('GET', '/api/dashboard')).corpo;

test('conta vazia: tudo zerado, 7 dias na semana, sem NaN/Infinity e com a data de hoje de São Paulo', async () => {
  const { s, admin } = await cenario();
  try {
    const d = await dash(admin);
    assert.equal(d.hoje, '2026-11-20');
    assert.deepEqual(d.contadores, { total: 0, inadimplentes: 0, ativos: 0, expiramHoje: 0, semServico: 0 });
    assert.deepEqual(d.financeiro, { mes: '2026-11', recebidoCentavos: 0, despesasCentavos: 0, lucroCentavos: 0, aReceberCentavos: 0 });
    assert.equal(d.semana.length, 7);
    assert.deepEqual(d.semana.map((x) => x.data), ['2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']);
    assert.ok(d.semana.every((x) => x.pedidos === 0 && x.receitaCentavos === 0 && x.ganhosCentavos === 0));
    assert.deepEqual(d.transacoes, []);
    assert.ok(!/NaN|Infinity|null/.test(JSON.stringify(d.contadores) + JSON.stringify(d.financeiro)));
  } finally { s.fechar(); }
});

test('contadores: inadimplente, expira hoje, ativo e sem vencimento, cada um no seu lugar', async () => {
  const { s, admin, plano, semValidade } = await cenario();
  try {
    const venc = { ontem: '2026-11-19', hoje: '2026-11-20', amanha: '2026-11-21', longe: '2027-03-01' };
    const ids = {};
    for (const [nome, data] of Object.entries(venc)) { ids[nome] = (await criarCliente(admin, plano, { nome: `Cli ${nome}` })).id; definirVencimento(s, ids[nome], data); }
    await criarCliente(admin, semValidade, { nome: 'Vitalício' }); // vencimento nulo
    const { contadores } = await dash(admin);
    assert.deepEqual(contadores, { total: 5, inadimplentes: 1, ativos: 4, expiramHoje: 1, semServico: 0 });
    // removido não conta
    await admin('DELETE', `/api/clientes/${ids.longe}`);
    assert.equal((await dash(admin)).contadores.total, 4);
  } finally { s.fechar(); }
});

test('A RECEBER: valor do plano de quem vence até o fim do mês (inclui atrasados); depois do mês e sem vencimento ficam de fora', async () => {
  const { s, admin, plano, semValidade } = await cenario();
  try {
    const casos = [['2026-10-30', 'atrasado'], ['2026-11-20', 'hoje'], ['2026-11-30', 'ultimo dia'], ['2026-12-01', 'mes que vem']];
    for (const [data, nome] of casos) { const c = await criarCliente(admin, plano, { nome }); definirVencimento(s, c.id, data); }
    await criarCliente(admin, semValidade, { nome: 'sem validade' });
    assert.equal((await dash(admin)).financeiro.aReceberCentavos, 3 * 3000);
  } finally { s.fechar(); }
});

test('RECEBIDO: renovar registra UMA cobrança paga (valor do plano) e entra no recebido, nas transações e na semana', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Bia' });
    definirVencimento(s, c.id, '2026-11-22');
    const r1 = await admin('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: '2026-11-22' });
    assert.equal(r1.status, 200);
    assert.equal((await admin('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: '2026-11-22' })).status, 409, '2ª vez com o mesmo vencimento não renova nem cobra');
    const d = await dash(admin);
    assert.equal(d.financeiro.recebidoCentavos, 3000);
    assert.equal(d.transacoes.length, 1);
    assert.deepEqual({ cliente: d.transacoes[0].cliente, plano: d.transacoes[0].plano, valor: d.transacoes[0].valorCentavos }, { cliente: 'Bia', plano: 'Mensal', valor: 3000 });
    assert.deepEqual(d.semana.at(-1), { data: '2026-11-20', pedidos: 1, receitaCentavos: 3000, ganhosCentavos: 3000 });
    const linha = s.db.prepare('SELECT estado, valor_centavos, vencimento_ref, pago_em FROM cobrancas').all();
    assert.equal(linha.length, 1);
    assert.deepEqual([linha[0].estado, linha[0].valor_centavos, linha[0].vencimento_ref], ['PAGA', 3000, '2026-11-22']);
    assert.ok(linha[0].pago_em);
  } finally { s.fechar(); }
});

test('RECEBIDO: 10 renovações simultâneas do mesmo cliente → uma cobrança só', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Corrida' });
    definirVencimento(s, c.id, '2026-11-22');
    const rs = await Promise.all(Array.from({ length: 10 }, () => admin('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: '2026-11-22' })));
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM cobrancas').get().n, 1);
    assert.equal((await dash(admin)).financeiro.recebidoCentavos, 3000);
  } finally { s.fechar(); }
});

test('FRONTEIRA DO MÊS em São Paulo: 23:30 de 30/11 conta em novembro; 00:30 de 01/12 já é dezembro', async () => {
  for (const [instante, mesEsperado, recebido] of [['2026-12-01T02:30:00Z', '2026-11', 3000], ['2026-12-01T03:30:00Z', '2026-12', 0]]) {
    const { s, admin, plano } = await cenario({ agora: new Date('2026-11-30T12:00:00Z') });
    try {
      const c = await criarCliente(admin, plano, { nome: 'Fim de mês' });
      definirVencimento(s, c.id, '2026-12-05');
      await admin('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: '2026-12-05' }); // paga em 30/11 12:00 SP
      relogio.agora = new Date(instante);
      const d = await dash(admin);
      assert.equal(d.financeiro.mes, mesEsperado, instante);
      assert.equal(d.financeiro.recebidoCentavos, recebido, instante);
    } finally { s.fechar(); }
  }
});

test('DESPESAS: validação, lista, exclusão lógica; só as do mês atual entram no resumo; lucro = recebido − despesas (pode ser negativo)', async () => {
  const { s, admin } = await cenario();
  try {
    const ok = await admin('POST', '/api/despesas', { descricao: 'Servidor', valorCentavos: 5000, data: '2026-11-10', categoria: 'servidor' });
    assert.equal(ok.status, 201);
    assert.deepEqual(Object.keys(ok.corpo).sort(), ['categoria', 'clienteId', 'clienteNome', 'contratacaoId', 'data', 'descricao', 'detalhes', 'id', 'servicoNome', 'tipo', 'valorCentavos']);
    await admin('POST', '/api/despesas', { descricao: 'Mês passado', valorCentavos: 9999, data: '2026-10-31', categoria: 'outros' });
    const apagada = (await admin('POST', '/api/despesas', { descricao: 'Apagada', valorCentavos: 7777, data: '2026-11-11', categoria: 'outros' })).corpo;
    assert.equal((await admin('DELETE', `/api/despesas/${apagada.id}`)).status, 204);
    assert.equal((await admin('DELETE', `/api/despesas/${apagada.id}`)).status, 404, '2ª exclusão');
    const d = await dash(admin);
    assert.deepEqual([d.financeiro.despesasCentavos, d.financeiro.recebidoCentavos, d.financeiro.lucroCentavos], [5000, 0, -5000]);
    const lista = (await admin('GET', '/api/despesas')).corpo;
    assert.deepEqual(lista.map((x) => x.descricao), ['Servidor', 'Mês passado'], 'mais recente primeiro; apagada some');
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM despesas').get().n, 3, 'exclusão é lógica: o registro continua no banco');
  } finally { s.fechar(); }
});

test('DESPESAS: entradas inválidas → 400 e nada é gravado', async () => {
  const { s, admin } = await cenario();
  try {
    const base = { descricao: 'Ok', valorCentavos: 100, data: '2026-11-10', categoria: 'outros' };
    const ruins = [{ descricao: '' }, { descricao: '   ' }, { descricao: 'x'.repeat(121) }, { descricao: 5 }, { valorCentavos: 0 }, { valorCentavos: -5 }, { valorCentavos: 1.5 }, { valorCentavos: '100' },
      { valorCentavos: 10 ** 12 }, { data: '2026-13-01' }, { data: '10/11/2026' }, { data: '2026-02-30' }, { data: null }, { categoria: 'hack' }, { categoria: undefined }];
    for (const r of ruins) { const x = await admin('POST', '/api/despesas', { ...base, ...r }); assert.equal(x.status, 400, JSON.stringify(r)); }
    assert.equal((await admin('POST', '/api/despesas', { ...base, dono: 99, owner_id: 99 })).status, 201);
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM despesas').get().n, 1);
    assert.equal(s.db.prepare('SELECT owner_id FROM despesas').get().owner_id, s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id, 'o dono vem da sessão');
  } finally { s.fechar(); }
});

test('OPERADOR: vê os contadores, NÃO vê dinheiro (financeiro, semana e transações nulos) e não acessa despesas', async () => {
  const { s, admin, plano } = await cenario();
  try {
    await criarCliente(admin, plano, { nome: 'Ana' });
    await admin('POST', '/api/equipe', { nome: 'Caio Op', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    const r = await op('GET', '/api/dashboard');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.contadores.total, 1);
    assert.deepEqual([r.corpo.financeiro, r.corpo.semana, r.corpo.transacoes], [null, null, null]);
    assert.equal((await op('GET', '/api/despesas')).status, 403);
    assert.equal((await op('POST', '/api/despesas', { descricao: 'x', valorCentavos: 1, data: '2026-11-10', categoria: 'outros' })).status, 403);
    assert.equal((await s.novoUsuario('zzz@b.com').then(() => fetch(`${s.base}/api/dashboard`))).status, 401, 'sem login');
  } finally { s.fechar(); }
});

test('ISOLAMENTO: números e despesas de uma conta nunca aparecem na outra', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const outro = await s.novoUsuario('bruno@b.com');
    const planoB = await novoProduto(outro, { nome: 'B', valorCentavos: 1234, diasValidade: 30 });
    const cb = await criarCliente(outro, planoB, { nome: 'Cliente B' });
    definirVencimento(s, cb.id, '2026-11-20');
    const dB = await outro('POST', '/api/despesas', { descricao: 'Despesa B', valorCentavos: 400, data: '2026-11-12', categoria: 'outros' });
    assert.equal(dB.status, 201);
    await criarCliente(admin, plano, { nome: 'Cliente A' });
    const a = await dash(admin);
    assert.equal(a.contadores.total, 1);
    assert.equal(a.financeiro.despesasCentavos, 0);
    assert.deepEqual((await admin('GET', '/api/despesas')).corpo, []);
    assert.equal((await admin('DELETE', `/api/despesas/${dB.corpo.id}`)).status, 404, 'não apaga despesa alheia');
    assert.equal(s.db.prepare('SELECT excluida_em FROM despesas').get().excluida_em, null);
    const b = await dash(outro);
    assert.deepEqual([b.contadores.total, b.contadores.expiramHoje, b.financeiro.despesasCentavos], [1, 1, 400]);
  } finally { s.fechar(); }
});

test('semana: soma por dia (pedidos, receita e ganhos = receita − despesas do dia)', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c1 = await criarCliente(admin, plano, { nome: 'Um' });
    const c2 = await criarCliente(admin, plano, { nome: 'Dois' });
    definirVencimento(s, c1.id, '2026-11-25'); definirVencimento(s, c2.id, '2026-11-25');
    await admin('POST', `/api/clientes/${c1.id}/renovar`, { vencimentoAtual: '2026-11-25' });
    await admin('POST', `/api/clientes/${c2.id}/renovar`, { vencimentoAtual: '2026-11-25' });
    await admin('POST', '/api/despesas', { descricao: 'Hoje', valorCentavos: 1000, data: '2026-11-20', categoria: 'outros' });
    await admin('POST', '/api/despesas', { descricao: 'Fora da semana', valorCentavos: 555, data: '2026-11-01', categoria: 'outros' });
    const hoje = (await dash(admin)).semana.at(-1);
    assert.deepEqual(hoje, { data: '2026-11-20', pedidos: 2, receitaCentavos: 6000, ganhosCentavos: 5000 });
  } finally { s.fechar(); }
});
