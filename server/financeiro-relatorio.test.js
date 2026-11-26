import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { intervaloDoPeriodo } from './services/financeiro.js';

// U9: relatório financeiro com a regra única. Cenário fechado (hoje = 20/11/2026, sexta), valores conferidos à mão.
const AGORA = new Date('2026-11-20T15:00:00Z');
const SVC = (produtoId, extra = {}) => ({ nomeServico: 'Musculação', produtoId, valorCentavos: 10000, inicio: '2026-11-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10, ...extra });
const rel = (u, q = '') => u('GET', `/api/financeiro/relatorio${q}`);

async function cenario() {
  const s = await subir(() => AGORA);
  const admin = await s.novoUsuario('ana@b.com');
  const dono = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  const planoA = await novoProduto(admin, { nome: 'Musculação plano', valorCentavos: 10000, diasValidade: 30, custos: [{ nome: 'Revisão', valorCentavos: 1000 }] });
  const planoB = await novoProduto(admin, { nome: 'Odonto plano', valorCentavos: 30000, diasValidade: 30, custos: [{ nome: 'Material', valorCentavos: 500 }, { nome: 'Energia', valorCentavos: 2000 }, { nome: 'Outros', valorCentavos: 1000 }] });
  const claudia = await criarCliente(admin, planoA, { nome: 'Cláudia' });
  const rita = await criarCliente(admin, planoB, { nome: 'Rita' });
  const musc = (await admin('POST', `/api/clientes/${claudia.id}/contratacoes`, SVC(planoA.id))).corpo;
  const odonto = (await admin('POST', `/api/clientes/${rita.id}/contratacoes`, SVC(planoB.id, { nomeServico: 'Odontológico', valorCentavos: 30000 }))).corpo;
  const cob = (cliente, servico, produto, valor, estado, extra) => s.db.prepare(
    'INSERT INTO cobrancas (owner_id, cliente_id, produto_id, contratacao_id, valor_centavos, vencimento_ref, estado, pago_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(dono, cliente.id, produto.id, servico.id, valor, extra.venc ?? '2026-11-01', estado, extra.pago ?? null);
  // pagas
  cob(claudia, musc, planoA, 10000, 'PAGA', { pago: '2026-11-05T13:00:00Z' });                  // nov
  cob(rita, odonto, planoB, 30000, 'PAGA', { pago: '2026-11-18T13:00:00Z', venc: '2026-11-02' }); // nov (quarta)
  cob(claudia, musc, planoA, 10000, 'PAGA', { pago: '2026-12-01T02:59:00Z', venc: '2026-11-03' }); // 30/11 23:59 em SP → nov
  cob(claudia, musc, planoA, 10000, 'PAGA', { pago: '2026-10-31T13:00:00Z', venc: '2026-10-05' }); // out
  cob(claudia, musc, planoA, 10000, 'PAGA', { pago: '2026-11-01T02:30:00Z', venc: '2026-10-06' }); // 31/10 23:30 em SP → out
  cob(claudia, musc, planoA, 4000, 'PAGA', { pago: '2027-01-01T01:00:00Z', venc: '2026-12-31' });  // 31/12 22:00 em SP → 2026
  cob(claudia, musc, planoA, 1500, 'PAGA', { pago: '2026-12-01T12:00:00Z', venc: '2026-12-01' });  // dez (logo depois de novembro)
  // abertas / ignoradas
  cob(claudia, musc, planoA, 10000, 'PENDENTE', { venc: '2026-11-25' });
  cob(rita, odonto, planoB, 30000, 'PENDENTE', { venc: '2026-12-02' });
  cob(claudia, musc, planoA, 9999, 'CANCELADA', { venc: '2026-11-20' });
  // despesas
  await admin('POST', '/api/despesas', { descricao: 'Energia', valorCentavos: 5000, data: '2026-11-10', categoria: 'energia' });
  await admin('POST', '/api/despesas', { descricao: 'Revisão extra', valorCentavos: 1000, data: '2026-11-12', categoria: 'manutencao', contratacaoId: musc.id });
  await admin('POST', '/api/despesas', { descricao: 'Mês passado', valorCentavos: 7777, data: '2026-10-31', categoria: 'outros' });
  const apagada = (await admin('POST', '/api/despesas', { descricao: 'Apagada', valorCentavos: 3333, data: '2026-11-15', categoria: 'outros' })).corpo;
  await admin('DELETE', `/api/despesas/${apagada.id}`);
  return { s, admin, planoA, planoB, claudia, rita, musc, odonto, dono };
}

test('mês: cenário fechado — recebido ≠ lucro; custo do plano (congelado) + despesa vinculada; gerais à parte', async () => {
  const { s, admin } = await cenario();
  try {
    const r = (await rel(admin, '?periodo=mes')).corpo;
    assert.deepEqual(r.periodo, { tipo: 'mes', de: '2026-11-01', ate: '2026-11-30' });
    assert.equal(r.recebidoCentavos, 50000);          // 10000 + 30000 + 10000 (30/11 23:59 SP)
    assert.equal(r.pendenteCentavos, 10000);          // só a PENDENTE que vence em novembro (cancelada e dezembro fora)
    assert.equal(r.custosPlanoCentavos, 5500);        // 1000 + 3500 + 1000 (snapshot das cobranças pagas)
    assert.equal(r.despesasGeraisCentavos, 5000);
    assert.equal(r.despesasVinculadasCentavos, 1000);
    assert.equal(r.custosServicoCentavos, 6500);      // 5500 + 1000
    assert.equal(r.despesasTotalCentavos, 6000);
    assert.equal(r.lucroEstimadoCentavos, 38500);     // 50000 − 5000 − 6500
    assert.equal(r.margemPercentual, 77);
    assert.deepEqual(r.filtros, { produtoId: null, clienteId: null, despesasGeraisIncluidas: true });
    // padrão sem parâmetros = mês atual
    assert.deepEqual((await rel(admin)).corpo, r);
  } finally { s.fechar(); }
});

test('exemplos do pedido: 100 − 10 = 90 e 300 − 35 = 265, por serviço e por plano', async () => {
  const { s, admin, planoA, planoB, claudia, rita } = await cenario();
  try {
    const rita5 = (await rel(admin, `?periodo=dia&data=2026-11-18&clienteId=${rita.id}`)).corpo;
    assert.deepEqual([rita5.recebidoCentavos, rita5.custosServicoCentavos, rita5.lucroEstimadoCentavos], [30000, 3500, 26500]);
    const c5 = (await rel(admin, `?periodo=dia&data=2026-11-05&produtoId=${planoA.id}`)).corpo;
    assert.deepEqual([c5.recebidoCentavos, c5.custosServicoCentavos, c5.lucroEstimadoCentavos, c5.margemPercentual], [10000, 1000, 9000, 90]);
    const b = (await rel(admin, `?periodo=mes&produtoId=${planoB.id}`)).corpo;
    assert.deepEqual([b.recebidoCentavos, b.lucroEstimadoCentavos, b.margemPercentual], [30000, 26500, 88.3]);
    const cl = (await rel(admin, `?periodo=mes&clienteId=${claudia.id}`)).corpo;
    // Cláudia: 20000 recebidos, custo de plano 2000 + despesa vinculada 1000; despesas gerais NÃO entram no filtro
    assert.deepEqual([cl.recebidoCentavos, cl.pendenteCentavos, cl.custosPlanoCentavos, cl.despesasVinculadasCentavos, cl.despesasGeraisCentavos, cl.lucroEstimadoCentavos], [20000, 10000, 2000, 1000, 0, 17000]);
    assert.equal(cl.filtros.despesasGeraisIncluidas, false);
    // despesa vinculada só ao plano A não aparece no plano B
    assert.equal(b.despesasVinculadasCentavos, 0);
  } finally { s.fechar(); }
});

test('faturamento por serviço e série por período', async () => {
  const { s, admin } = await cenario();
  try {
    const r = (await rel(admin, '?periodo=mes')).corpo;
    assert.deepEqual(r.porServico, [
      { servico: 'Odontológico', recebidoCentavos: 30000, pagamentos: 1, custoPlanoCentavos: 3500 },
      { servico: 'Musculação', recebidoCentavos: 20000, pagamentos: 2, custoPlanoCentavos: 2000 },
    ]);
    assert.equal(r.serie.granularidade, 'dia');
    assert.equal(r.serie.pontos.length, 30);
    assert.equal(r.serie.pontos[0].periodo, '2026-11-01');
    assert.equal(r.serie.pontos.reduce((t, p) => t + p.recebidoCentavos, 0), r.recebidoCentavos);
    assert.equal(r.serie.pontos.reduce((t, p) => t + p.lucroCentavos, 0), r.lucroEstimadoCentavos);
    assert.equal(r.serie.pontos.find((p) => p.periodo === '2026-11-30').recebidoCentavos, 10000);
    assert.equal(r.serie.pontos.find((p) => p.periodo === '2026-11-10').despesasCentavos, 5000);
    const ano = (await rel(admin, '?periodo=ano&data=2026-06-15')).corpo;
    assert.equal(ano.serie.granularidade, 'mes');
    assert.equal(ano.serie.pontos.length, 12);
    assert.equal(ano.serie.pontos[10].periodo, '2026-11');
    assert.equal(ano.serie.pontos[10].recebidoCentavos, 50000);
  } finally { s.fechar(); }
});

test('bordas: semana seg–dom, virada de mês e de ano (dia de São Paulo), personalizado, ano seguinte vazio', async () => {
  const { s, admin } = await cenario();
  try {
    const sem = (await rel(admin, '?periodo=semana')).corpo; // 20/11/2026 é sexta
    assert.deepEqual(sem.periodo, { tipo: 'semana', de: '2026-11-16', ate: '2026-11-22' });
    assert.equal(sem.recebidoCentavos, 30000);
    assert.equal((await rel(admin, '?periodo=semana&data=2026-11-22')).corpo.periodo.de, '2026-11-16'); // domingo ainda é da mesma semana
    const seg = (await rel(admin, '?periodo=semana&data=2026-11-23')).corpo; // segunda abre outra
    assert.deepEqual([seg.periodo.de, seg.periodo.ate, seg.recebidoCentavos, seg.pendenteCentavos], ['2026-11-23', '2026-11-29', 0, 10000]);
    const out = (await rel(admin, '?periodo=mes&data=2026-10-15')).corpo; // 31/10 13:00Z e 31/10 23:30 SP (01/11 02:30Z)
    assert.equal(out.recebidoCentavos, 20000);
    assert.equal(out.despesasGeraisCentavos, 7777);
    const ano = (await rel(admin, '?periodo=ano')).corpo; // inclui 31/12 22:00 SP (01/01 UTC)
    assert.equal(ano.recebidoCentavos, 75500);
    assert.equal((await rel(admin, '?periodo=ano&data=2027-03-01')).corpo.recebidoCentavos, 0);
    const per = (await rel(admin, '?periodo=personalizado&de=2026-10-31&ate=2026-11-01')).corpo;
    assert.equal(per.recebidoCentavos, 20000);
    assert.equal((await rel(admin, '?periodo=personalizado&de=2026-11-05&ate=2026-11-05')).corpo.recebidoCentavos, 10000);
  } finally { s.fechar(); }
});

test('validação dos parâmetros e filtros de outra empresa', async () => {
  const { s, admin } = await cenario();
  try {
    for (const q of ['?periodo=hora', '?periodo=dia&data=2026-02-30', '?periodo=personalizado', '?periodo=personalizado&de=2026-11-10&ate=2026-11-01',
      '?periodo=personalizado&de=2020-01-01&ate=2026-11-01', '?produtoId=abc', '?produtoId=99999', '?clienteId=-1', '?clienteId=99999', '?periodo=dia&periodo=mes', '?de=2026-11-01&de=2026-11-02&periodo=personalizado']) {
      assert.equal((await rel(admin, q)).status, 400, q);
    }
    const outro = await s.novoUsuario('bia@b.com');
    const pb = await novoProduto(outro, { nome: 'Da Bia', valorCentavos: 100, diasValidade: 30 });
    const cb = await criarCliente(outro, pb, { nome: 'Cliente da Bia' });
    assert.equal((await rel(admin, `?produtoId=${pb.id}`)).status, 400);
    assert.equal((await rel(admin, `?clienteId=${cb.id}`)).status, 400);
    // a empresa vazia não enxerga nada da Ana e não gera NaN/Infinity
    const vazio = await rel(outro, '?periodo=ano');
    assert.equal(vazio.status, 200);
    assert.deepEqual([vazio.corpo.recebidoCentavos, vazio.corpo.lucroEstimadoCentavos, vazio.corpo.margemPercentual, vazio.corpo.porServico.length], [0, 0, null, 0]);
    assert.ok(!/NaN|Infinity/.test(JSON.stringify(vazio.corpo)));
  } finally { s.fechar(); }
});

test('o Resumo financeiro do dashboard continua igual ao de antes para o mesmo mês', async () => {
  const { s, admin } = await cenario();
  try {
    const d = (await admin('GET', '/api/dashboard')).corpo.financeiro;
    const r = (await rel(admin, '?periodo=mes')).corpo;
    assert.equal(d.recebidoCentavos, r.recebidoCentavos);
    assert.equal(d.despesasCentavos, r.despesasTotalCentavos);       // o dashboard soma gerais + vinculadas, como antes
    assert.equal(d.lucroCentavos, d.recebidoCentavos - d.despesasCentavos); // a conta do dashboard não mudou (sem custos do plano)
  } finally { s.fechar(); }
});

test('permissão: operador 403, sem login 401; custo do plano nunca é lido da tabela de despesas', async () => {
  const { s, admin, dono } = await cenario();
  try {
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    assert.equal((await rel(op)).status, 403);
    assert.equal((await fetch(`${s.base}/api/financeiro/relatorio`)).status, 401);
    // nenhuma despesa nasceu dos custos de plano
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM despesas WHERE owner_id = ?').get(dono).n, 4);
  } finally { s.fechar(); }
});

test('intervaloDoPeriodo: fevereiro bissexto, dezembro, domingo e segunda', () => {
  const ag = new Date('2026-11-20T15:00:00Z');
  assert.deepEqual(intervaloDoPeriodo({ periodo: 'mes', data: '2028-02-10' }, ag), { tipo: 'mes', de: '2028-02-01', ate: '2028-02-29' });
  assert.deepEqual(intervaloDoPeriodo({ periodo: 'mes', data: '2026-12-31' }, ag), { tipo: 'mes', de: '2026-12-01', ate: '2026-12-31' });
  assert.deepEqual(intervaloDoPeriodo({ periodo: 'semana', data: '2026-11-15' }, ag), { tipo: 'semana', de: '2026-11-09', ate: '2026-11-15' });
  assert.deepEqual(intervaloDoPeriodo({ periodo: 'semana', data: '2026-11-16' }, ag), { tipo: 'semana', de: '2026-11-16', ate: '2026-11-22' });
  assert.deepEqual(intervaloDoPeriodo({ periodo: 'semana', data: '2026-12-30' }, ag), { tipo: 'semana', de: '2026-12-28', ate: '2027-01-03' });
});
