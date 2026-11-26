import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { ativarAgendadas, dataDeGeracao } from './lib/contratacoes.js';

// S3: criar/pré-visualizar/listar contratações. O plano só PREENCHE os padrões; o admin personaliza tudo por serviço.
// Criar NÃO gera cobrança: a cobrança nasce depois (data do primeiro aviso), nunca no cadastro.
const clock = { agora: new Date('2026-12-01T15:00:00Z') }; // 12:00 em São Paulo, 01/12/2026
const relogio = () => clock.agora;

async function cenario() {
  clock.agora = new Date('2026-12-01T15:00:00Z');
  const s = await subir(relogio);
  const admin = await s.novoUsuario('ana@b.com');
  const yoga = await novoProduto(admin, { nome: 'Yoga', valorCentavos: 10000, diasValidade: 30 });
  const claudia = await criarCliente(admin, yoga, { nome: 'Cláudia' });
  return { s, admin, yoga, claudia };
}
const criar = (u, clienteId, corpo) => u('POST', `/api/clientes/${clienteId}/contratacoes`, corpo);
const CLAUDIA = { nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', validadeDias: 30 };
const cobrancas = (s) => s.db.prepare('SELECT COUNT(*) n FROM cobrancas').get().n;

test('Cláudia/Yoga: início 01/12, primeiro vencimento 10/12, todo dia 10 — NENHUMA cobrança em 01/12', async () => {
  const { s, admin, claudia } = await cenario();
  try {
    const antes = cobrancas(s);
    const r = await criar(admin, claudia.id, CLAUDIA);
    assert.equal(r.status, 201);
    const c = r.corpo;
    assert.deepEqual([c.nomeServico, c.valorCentavos, c.inicio, c.validadeInicio, c.primeiroVencimento, c.proximoVencimento, c.modalidade, c.diaFixo, c.status, c.origem],
      ['Yoga', 10000, '2026-12-01', '2026-12-01', '2026-12-10', '2026-12-10', 'DATA_FIXA_MENSAL', 10, 'ATIVA', 'MANUAL']);
    assert.equal(c.diasRestantes, 9);
    assert.equal(c.periodoInicial, 'INTEGRAL');
    assert.equal(c.valorPrimeiroCentavos, null);
    assert.deepEqual(c.avisos, { antes: [3, 1], noVencimento: true, apos: [1, 3, 7] });
    assert.equal(c.cobrancaGeradaEm, '2026-12-07', 'a cobrança nasce no primeiro aviso (3 dias antes), nunca no dia 01');
    assert.equal(cobrancas(s), antes, 'criar a contratação não cria cobrança');
    const h = s.db.prepare("SELECT acao, usuario_id FROM contratacao_historico WHERE contratacao_id = ? ORDER BY id").all(c.id);
    assert.deepEqual(h.map((x) => x.acao), ['CRIADA']);
    assert.ok(h[0].usuario_id > 0);
  } finally { s.fechar(); }
});

test('prévia: devolve os próximos vencimentos e valores sem gravar nada', async () => {
  const { s, admin } = await cenario();
  try {
    const antesK = s.db.prepare('SELECT COUNT(*) n FROM contratacoes').get().n;
    const r = await admin('POST', '/api/contratacoes/previa', { ...CLAUDIA, quantidade: 4 });
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.calendario.map((x) => x.vencimento), ['2026-12-10', '2027-01-10', '2027-02-10', '2027-03-10']);
    assert.ok(r.corpo.calendario.every((x) => x.valorCentavos === 10000 && x.tipo === 'NORMAL'));
    assert.equal(r.corpo.cobrancaGeradaEm, '2026-12-07');
    assert.equal(r.corpo.proximoVencimento, '2026-12-10');
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM contratacoes').get().n, antesK);
    // mesmo contrato de validação
    assert.equal((await admin('POST', '/api/contratacoes/previa', { ...CLAUDIA, diaFixo: 40 })).status, 400);
    assert.equal((await admin('POST', '/api/contratacoes/previa', { ...CLAUDIA, quantidade: 500 })).status, 400);
  } finally { s.fechar(); }
});

test('clientes A–E do pedido: cada contratação segue a própria regra e uma não mexe na outra nem no plano', async () => {
  const { s, admin, yoga } = await cenario();
  try {
    const mus = await novoProduto(admin, { nome: 'Musculação', valorCentavos: 10000, diasValidade: 30 });
    const danca = await novoProduto(admin, { nome: 'Dança', valorCentavos: 5000, diasValidade: 15 });
    const mk = async (nome, produto) => criarCliente(admin, produto, { nome });
    const A = await mk('A', mus); const B = await mk('B', mus); const C = await mk('C', mus); const D = await mk('D', danca); const E = await mk('E', yoga);
    const planosAntes = JSON.stringify(s.db.prepare('SELECT * FROM produtos ORDER BY id').all());
    const venc = (id) => s.db.prepare('SELECT vencimento FROM clientes WHERE id = ?').get(id).vencimento;
    const vencAntes = [A, B, C, D, E].map((c) => venc(c.id));

    const a = (await criar(admin, A.id, { produtoId: mus.id, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL' })).corpo;
    const b = (await criar(admin, B.id, { produtoId: mus.id, inicio: '2026-12-01', primeiroVencimento: '2026-12-15', modalidade: 'DATA_FIXA_MENSAL' })).corpo;
    const c = (await criar(admin, C.id, { produtoId: mus.id, inicio: '2026-12-01', primeiroVencimento: '2026-12-01', modalidade: 'INTERVALO_DIAS', intervalo: 30 })).corpo;
    const d = (await criar(admin, D.id, { produtoId: danca.id, inicio: '2026-12-01', primeiroVencimento: '2026-12-01', modalidade: 'INTERVALO_DIAS', intervalo: 15 })).corpo;
    const e = (await criar(admin, E.id, { produtoId: yoga.id, valorCentavos: 8000, inicio: '2026-12-01', primeiroVencimento: '2026-12-01', modalidade: 'INTERVALO_MESES', intervalo: 3 })).corpo;
    assert.deepEqual([a.diaFixo, b.diaFixo], [10, 15], 'o dia fixo sai do primeiro vencimento quando não informado');
    assert.deepEqual([e.valorCentavos, e.intervalo, e.diaFixo], [8000, 3, 1], 'preço personalizado para este cliente');
    assert.deepEqual([c.intervalo, d.intervalo, c.proximoVencimento, d.proximoVencimento], [30, 15, '2026-12-01', '2026-12-01']);
    const prev = async (corpo) => (await admin('POST', '/api/contratacoes/previa', { ...corpo, quantidade: 3 })).corpo.calendario.map((x) => x.vencimento);
    assert.deepEqual(await prev({ produtoId: mus.id, inicio: '2026-12-01', primeiroVencimento: '2026-12-15', modalidade: 'DATA_FIXA_MENSAL' }), ['2026-12-15', '2027-01-15', '2027-02-15']);
    assert.deepEqual(await prev({ inicio: '2026-12-01', primeiroVencimento: '2026-12-01', modalidade: 'INTERVALO_DIAS', intervalo: 15, nomeServico: 'D', valorCentavos: 1 }), ['2026-12-01', '2026-12-16', '2026-12-31']);
    assert.deepEqual(await prev({ inicio: '2026-12-01', primeiroVencimento: '2026-12-01', modalidade: 'INTERVALO_MESES', intervalo: 3, nomeServico: 'E', valorCentavos: 1 }), ['2026-12-01', '2027-03-01', '2027-06-01']);

    assert.equal(JSON.stringify(s.db.prepare('SELECT * FROM produtos ORDER BY id').all()), planosAntes, 'o plano-modelo não muda');
    assert.deepEqual([A, B, C, D, E].map((x) => venc(x.id)), vencAntes, 'o cadastro simples do cliente não muda');
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM contratacoes WHERE origem = 'MANUAL'").get().n, 5);
    assert.equal(cobrancas(s), 0);
  } finally { s.fechar(); }
});

test('padrões do plano: só {produtoId} já preenche nome, valor e validade; sem primeiro vencimento = começa cobrando no início', async () => {
  const { s, admin, yoga, claudia } = await cenario();
  try {
    const c = (await criar(admin, claudia.id, { produtoId: yoga.id })).corpo;
    assert.deepEqual([c.nomeServico, c.valorCentavos, c.validadeDias, c.inicio, c.primeiroVencimento, c.proximoVencimento, c.modalidade, c.intervalo, c.produtoId],
      ['Yoga', 10000, 30, '2026-12-01', '2026-12-01', '2026-12-01', 'INTERVALO_DIAS', 30, yoga.id]);
    // plano com padrões próprios (dia fixo 10)
    s.db.prepare("UPDATE produtos SET modalidade_padrao = 'DATA_FIXA_MENSAL', dia_fixo_padrao = 10 WHERE id = ?").run(yoga.id);
    const d = (await criar(admin, claudia.id, { produtoId: yoga.id, nomeServico: 'Yoga das 7h', primeiroVencimento: '2026-12-20' })).corpo;
    assert.deepEqual([d.modalidade, d.diaFixo, d.nomeServico, d.primeiroVencimento], ['DATA_FIXA_MENSAL', 10, 'Yoga das 7h', '2026-12-20']);
  } finally { s.fechar(); }
});

test('período inicial: CORTESIA não cobra o 1º período nem o cobra depois; PROPORCIONAL calcula; INTEGRAL cobra cheio', async () => {
  const { s, admin, claudia } = await cenario();
  try {
    const cort = (await criar(admin, claudia.id, { ...CLAUDIA, periodoInicial: 'CORTESIA' })).corpo;
    assert.deepEqual([cort.periodoInicial, cort.primeiroVencimento, cort.proximoVencimento, cort.valorPrimeiroCentavos], ['CORTESIA', '2026-12-10', '2027-01-10', null]);
    const pc = (await admin('POST', '/api/contratacoes/previa', { ...CLAUDIA, periodoInicial: 'CORTESIA', quantidade: 3 })).corpo;
    assert.deepEqual(pc.calendario.map((x) => [x.vencimento, x.valorCentavos, x.tipo]), [['2026-12-10', 0, 'CORTESIA'], ['2027-01-10', 10000, 'NORMAL'], ['2027-02-10', 10000, 'NORMAL']]);
    assert.equal(pc.proximoVencimento, '2027-01-10');

    const prop = (await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Yoga B', periodoInicial: 'PROPORCIONAL' })).corpo;
    assert.deepEqual([prop.valorPrimeiroCentavos, prop.proximoVencimento], [2903, '2026-12-10']); // 10000 × 9 ÷ 31
    const pp = (await admin('POST', '/api/contratacoes/previa', { ...CLAUDIA, periodoInicial: 'PROPORCIONAL', quantidade: 2 })).corpo;
    assert.deepEqual(pp.calendario.map((x) => [x.valorCentavos, x.tipo]), [[2903, 'PROPORCIONAL'], [10000, 'NORMAL']]);
    assert.deepEqual(pp.calendario.map((x) => x.vencimento), ['2026-12-10', '2027-01-10'], 'o ciclo normal começa no vencimento seguinte');
    const manual = (await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Yoga C', periodoInicial: 'PROPORCIONAL', valorPrimeiroCentavos: 3500 })).corpo;
    assert.equal(manual.valorPrimeiroCentavos, 3500, 'o admin pode ajustar o valor proporcional');

    const inteiro = (await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Yoga D', valorPrimeiroCentavos: 999 })).corpo;
    assert.equal(inteiro.valorPrimeiroCentavos, null, 'integral ignora valor do primeiro período');

    // não faz sentido sem ciclo seguinte
    for (const periodoInicial of ['CORTESIA', 'PROPORCIONAL']) {
      assert.equal((await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Avulso', modalidade: 'UNICA', periodoInicial })).status, 400, periodoInicial);
    }
    assert.equal((await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Avulso', modalidade: 'UNICA' })).status, 201);
    assert.equal(cobrancas(s), 0);
  } finally { s.fechar(); }
});

test('pagamento único e datas personalizadas', async () => {
  const { s, admin, claudia } = await cenario();
  try {
    const u = (await criar(admin, claudia.id, { nomeServico: 'Avaliação', valorCentavos: 15000, inicio: '2026-12-01', primeiroVencimento: '2026-12-05', modalidade: 'UNICA' })).corpo;
    assert.deepEqual([u.modalidade, u.proximoVencimento, u.validadeDias], ['UNICA', '2026-12-05', null]);
    const p = (await criar(admin, claudia.id, { nomeServico: 'Pacote', valorCentavos: 9000, inicio: '2026-12-01', primeiroVencimento: '2026-12-05', modalidade: 'PERSONALIZADA', datas: ['2026-12-20', '2027-02-14'] })).corpo;
    assert.deepEqual(p.datas, ['2026-12-20', '2027-02-14']);
    const pv = (await admin('POST', '/api/contratacoes/previa', { nomeServico: 'Pacote', valorCentavos: 9000, inicio: '2026-12-01', primeiroVencimento: '2026-12-05', modalidade: 'PERSONALIZADA', datas: ['2026-12-20', '2027-02-14'], quantidade: 10 })).corpo;
    assert.deepEqual(pv.calendario.map((x) => x.vencimento), ['2026-12-05', '2026-12-20', '2027-02-14']);
    const antes = await criar(admin, claudia.id, { nomeServico: 'X', valorCentavos: 1, inicio: '2026-12-01', primeiroVencimento: '2026-12-05', modalidade: 'PERSONALIZADA', datas: ['2026-12-04'] });
    assert.equal(antes.status, 400, 'datas personalizadas precisam ser depois do primeiro vencimento');
  } finally { s.fechar(); }
});

test('início no futuro = AGENDADA; vira ATIVA quando o dia chega (idempotente)', async () => {
  const { s, admin, claudia } = await cenario();
  try {
    const c = (await criar(admin, claudia.id, { ...CLAUDIA, inicio: '2026-12-05', primeiroVencimento: '2026-12-10' })).corpo;
    assert.equal(c.status, 'AGENDADA');
    assert.equal(ativarAgendadas(s.db, clock.agora), 0);
    clock.agora = new Date('2026-12-05T03:00:00Z'); // 00:00 de 05/12 em SP
    assert.equal(ativarAgendadas(s.db, clock.agora), 1);
    assert.equal(ativarAgendadas(s.db, clock.agora), 0);
    const k = s.db.prepare('SELECT status, versao FROM contratacoes WHERE id = ?').get(c.id);
    assert.equal(k.status, 'ATIVA'); assert.equal(k.versao, 2);
    assert.ok(s.db.prepare("SELECT 1 FROM contratacao_historico WHERE contratacao_id = ? AND campo = 'status' AND depois = 'ATIVA'").get(c.id));
    // início no passado (já usa o serviço) entra ATIVA
    assert.equal((await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Antiga', inicio: '2026-11-01', primeiroVencimento: '2026-12-20' })).corpo.status, 'ATIVA');
  } finally { s.fechar(); }
});

test('geração da cobrança: data do primeiro aviso, nunca antes do início', () => {
  assert.equal(dataDeGeracao({ inicio: '2026-12-01', vencimento: '2026-12-10', antes: [7, 3, 1] }), '2026-12-03');
  assert.equal(dataDeGeracao({ inicio: '2026-12-01', vencimento: '2026-12-10', antes: [3, 1] }), '2026-12-07');
  assert.equal(dataDeGeracao({ inicio: '2026-12-08', vencimento: '2026-12-10', antes: [7] }), '2026-12-08', 'não nasce antes do início');
  assert.equal(dataDeGeracao({ inicio: '2026-12-01', vencimento: '2026-12-10', antes: [] }), '2026-12-10', 'sem aviso antes: no vencimento');
  assert.equal(dataDeGeracao({ inicio: '2026-12-01', vencimento: '2026-12-01', antes: [3] }), '2026-12-01');
});

test('avisos personalizados são guardados por serviço e limitados', async () => {
  const { s, admin, claudia } = await cenario();
  try {
    const c = (await criar(admin, claudia.id, { ...CLAUDIA, avisos: { antes: [1, 7, 3], noVencimento: false, apos: [2] } })).corpo;
    assert.deepEqual(c.avisos, { antes: [7, 3, 1], noVencimento: false, apos: [2] }, 'ordenados');
    assert.equal(c.cobrancaGeradaEm, '2026-12-03');
    const ruins = [
      { antes: [0] }, { antes: [61] }, { antes: [1.5] }, { antes: ['3'] }, { antes: [3, 3] }, { antes: 'x' }, { apos: [91] }, { apos: [1, 1] }, { noVencimento: 'sim' },
      { antes: [1, 2, 3, 4, 5, 6, 7], apos: [1, 2, 3, 4, 5, 6] },    // 7 + 1 + 6 = 14 > 12 por ciclo
      { antes: Array.from({ length: 11 }, (_, i) => i + 1) },        // mais de 10 numa lista
      { antes: Array.from({ length: 11 }, (_, i) => i + 1), noVencimento: false, apos: [] }, // 11 ≤ 12 no total, mas a lista passa de 10
    ];
    for (const a of ruins) assert.equal((await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'R', avisos: a })).status, 400, JSON.stringify(a));
    const doze = (await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Doze', avisos: { antes: [1, 2, 3, 4, 5], noVencimento: true, apos: [1, 2, 3, 4, 5, 6] } }));
    assert.equal(doze.status, 201, 'exatamente 12 é permitido');
  } finally { s.fechar(); }
});

test('validação: campo ruim = 400, nada gravado; campos desconhecidos (owner, status, versão) são ignorados', async () => {
  const { s, admin, claudia } = await cenario();
  try {
    const ruins = [
      { produtoId: 99999 }, { produtoId: 'x' }, { nomeServico: '' }, { nomeServico: 'x'.repeat(81) }, { nomeServico: 5 },
      { valorCentavos: -1 }, { valorCentavos: 1.5 }, { valorCentavos: 100_000_000 }, { valorCentavos: '100' },
      { inicio: '01/12/2026' }, { inicio: '2026-02-30' }, { inicio: '1999-01-01' }, { inicio: '2101-01-01', primeiroVencimento: '2101-01-02' }, { primeiroVencimento: '2101-01-01' }, { validadeInicio: '2101-01-01' },
      { primeiroVencimento: '2026-11-30' }, { primeiroVencimento: 'amanhã' },
      { validadeInicio: '2026-13-01' }, { validadeDias: 0 }, { validadeDias: 3651 }, { validadeDias: 1.5 },
      { modalidade: 'QUINZENAL' }, { diaFixo: 32 }, { diaFixo: 0 }, { modalidade: 'INTERVALO_DIAS', intervalo: 0 }, { modalidade: 'INTERVALO_DIAS', intervalo: 3651 }, { modalidade: 'INTERVALO_DIAS' },
      { modalidade: 'INTERVALO_MESES', intervalo: 25 }, { modalidade: 'PERSONALIZADA' }, { modalidade: 'PERSONALIZADA', datas: [] },
      { periodoInicial: 'DESCONTO' }, { politicaAtraso: 'QUALQUER' }, { valorPrimeiroCentavos: -1, periodoInicial: 'PROPORCIONAL' },
    ];
    for (const ruim of ruins) {
      const r = await criar(admin, claudia.id, { ...CLAUDIA, ...ruim });
      assert.equal(r.status, 400, JSON.stringify(ruim));
      assert.equal(typeof r.corpo.erro, 'string');
    }
    assert.equal((await criar(admin, claudia.id, 'texto')).status, 400);
    assert.equal((await criar(admin, claudia.id, [1])).status, 400);
    assert.equal((await criar(admin, claudia.id, { valorCentavos: 100 })).status, 400, 'sem plano nem nome');
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM contratacoes WHERE origem = 'MANUAL'").get().n, 0);

    const outra = await s.novoUsuario('bia@b.com');
    const donoB = s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('bia@b.com').id;
    const ok = (await criar(admin, claudia.id, { ...CLAUDIA, owner_id: donoB, ownerId: donoB, status: 'CANCELADA', versao: 99, origem: 'CLIENTE_LEGADO', id: 1, clienteId: 9999 })).corpo;
    assert.deepEqual([ok.status, ok.versao, ok.origem, ok.clienteId], ['ATIVA', 1, 'MANUAL', claudia.id]);
    assert.equal(s.db.prepare('SELECT owner_id FROM contratacoes WHERE id = ?').get(ok.id).owner_id, s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('ana@b.com').id);
    void outra;
  } finally { s.fechar(); }
});

test('envio duplo (mesmos dados) não cria dois serviços: 409 com o id do que já existe', async () => {
  const { s, admin, claudia } = await cenario();
  try {
    const a = await criar(admin, claudia.id, CLAUDIA);
    const b = await criar(admin, claudia.id, CLAUDIA);
    assert.equal(b.status, 409);
    assert.equal(b.corpo.contratacaoId, a.corpo.id);
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM contratacoes WHERE origem = 'MANUAL'").get().n, 1);
    // outro serviço, mesmo cliente: livre
    assert.equal((await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Musculação' })).status, 201);
    // cancelado não conta como duplicado
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE id = ?").run(a.corpo.id);
    assert.equal((await criar(admin, claudia.id, CLAUDIA)).status, 201);
  } finally { s.fechar(); }
});

test('listar: por cliente e geral (filtros), com o espelho do cadastro; detalhe por id', async () => {
  const { s, admin, yoga, claudia } = await cenario();
  try {
    const outroCliente = await criarCliente(admin, yoga, { nome: 'Augusto' });
    const c1 = (await criar(admin, claudia.id, CLAUDIA)).corpo;
    await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Pilates', inicio: '2026-12-20', primeiroVencimento: '2026-12-25' });
    await criar(admin, outroCliente.id, { ...CLAUDIA, nomeServico: 'Yoga' });

    const doCliente = (await admin('GET', `/api/clientes/${claudia.id}/contratacoes`)).corpo;
    assert.equal(doCliente.length, 3, 'espelho do cadastro + 2 serviços');
    assert.deepEqual(doCliente.map((x) => x.origem).sort(), ['CLIENTE_LEGADO', 'MANUAL', 'MANUAL']);
    const todas = (await admin('GET', '/api/contratacoes')).corpo;
    assert.equal(todas.length, 5);
    assert.deepEqual((await admin('GET', '/api/contratacoes?status=AGENDADA')).corpo.map((x) => x.nomeServico), ['Pilates']);
    assert.equal((await admin('GET', `/api/contratacoes?clienteId=${outroCliente.id}`)).corpo.length, 2);
    assert.equal((await admin('GET', '/api/contratacoes?status=XYZ')).status, 400);
    assert.equal((await admin('GET', '/api/contratacoes?clienteId=abc')).status, 400);
    const um = await admin('GET', `/api/contratacoes/${c1.id}`);
    assert.equal(um.status, 200);
    assert.equal(um.corpo.id, c1.id);
    assert.equal((await admin('GET', '/api/contratacoes/abc')).status, 404);
    assert.equal((await admin('GET', '/api/contratacoes/999999')).status, 404);
    assert.equal((await admin('GET', '/api/clientes/999999/contratacoes')).status, 404);
    const texto = JSON.stringify(todas);
    assert.ok(!/contato|telefone|whatsapp|"nome":/i.test(texto), 'a lista de serviços não traz dado pessoal do cliente');
  } finally { s.fechar(); }
});

test('permissões: anônimo 401, operador só lê, admin faz tudo', async () => {
  const { s, admin, claudia } = await cenario();
  try {
    const k = (await criar(admin, claudia.id, CLAUDIA)).corpo;
    assert.equal((await fetch(`${s.base}/api/contratacoes`)).status, 401);
    assert.equal((await fetch(`${s.base}/api/clientes/${claudia.id}/contratacoes`)).status, 401);
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await op('GET', '/api/contratacoes')).status, 200);
    assert.equal((await op('GET', `/api/contratacoes/${k.id}`)).status, 200);
    assert.equal((await op('GET', `/api/clientes/${claudia.id}/contratacoes`)).status, 200);
    assert.equal((await criar(op, claudia.id, { ...CLAUDIA, nomeServico: 'Op' })).status, 403);
    assert.equal((await op('POST', '/api/contratacoes/previa', CLAUDIA)).status, 403);
  } finally { s.fechar(); }
});

test('isolamento: outra empresa não cria, lê nem lista; plano de outra empresa é recusado; cliente removido = 404', async () => {
  const { s, admin, yoga, claudia } = await cenario();
  try {
    const outra = await s.novoUsuario('bia@b.com');
    const planoB = await novoProduto(outra, { nome: 'Dela' });
    const clienteB = await criarCliente(outra, planoB, { nome: 'Cláudia' }); // mesmo nome, outra empresa
    const k = (await criar(admin, claudia.id, CLAUDIA)).corpo;
    assert.equal((await criar(outra, claudia.id, CLAUDIA)).status, 404, 'cliente de outra empresa');
    assert.equal((await outra('GET', `/api/contratacoes/${k.id}`)).status, 404);
    assert.equal((await outra('GET', `/api/clientes/${claudia.id}/contratacoes`)).status, 404);
    assert.ok(!(await outra('GET', '/api/contratacoes')).corpo.some((x) => x.id === k.id));
    assert.equal((await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Z', produtoId: planoB.id })).status, 400, 'plano de outra empresa');
    assert.equal((await criar(outra, clienteB.id, { ...CLAUDIA, produtoId: yoga.id })).status, 400);
    assert.equal((await criar(outra, clienteB.id, CLAUDIA)).status, 201, 'cada empresa tem as suas contratações para a "Cláudia" dela');
    assert.equal((await admin('GET', '/api/contratacoes')).corpo.every((x) => [claudia.id].includes(x.clienteId)), true);

    await admin('DELETE', `/api/clientes/${claudia.id}`);
    assert.equal((await criar(admin, claudia.id, { ...CLAUDIA, nomeServico: 'Tarde' })).status, 404);
  } finally { s.fechar(); }
});
