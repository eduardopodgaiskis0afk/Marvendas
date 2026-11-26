import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente } from './test-utils.js';

// S6: o modelo de contratações chega ao resto do sistema.
//  - Dashboard/lista contam por SERVIÇO: o cliente vale o pior serviço; quem não tem serviço vivo conta à parte;
//  - registrar pagamento de um serviço: baixa única (compare-and-swap), próximo vencimento pela regra do serviço;
//  - cliente duplicado na mesma empresa vira AVISO (nunca bloqueia, nunca mescla; outra empresa nunca aparece);
//  - plano-modelo guarda padrões de recorrência (e não altera serviços já criados).
const clock = { agora: new Date('2026-12-08T15:00:00Z') }; // 08/12/2026 12:00 em SP
const relogio = () => clock.agora;
const YOGA = { nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-05', modalidade: 'DATA_FIXA_MENSAL', validadeDias: 30 };

async function cenario() {
  clock.agora = new Date('2026-12-08T15:00:00Z');
  const s = await subir(relogio);
  const admin = await s.novoUsuario('ana@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  return { s, admin, plano };
}
const dash = async (u) => (await u('GET', '/api/dashboard')).corpo;

// ---------- Dashboard e lista por contratação ----------
test('dashboard: o cliente vale o pior serviço; sem serviço vivo conta à parte; a receber soma serviços', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });            // espelho vence 07/01/2027
    const b = await criarCliente(admin, plano, { nome: 'Beto' });
    const c = await criarCliente(admin, plano, { nome: 'Caio' });           // só o espelho, em dia
    await admin('POST', `/api/clientes/${a.id}/contratacoes`, YOGA);        // vence 05/12 (atrasado)
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ?").run(b.id); // Beto: nenhum serviço vivo
    const d = await dash(admin);
    assert.deepEqual(d.contadores, { total: 3, inadimplentes: 1, ativos: 1, expiramHoje: 0, semServico: 1 });
    assert.equal(d.contadores.total, d.contadores.ativos + d.contadores.inadimplentes + d.contadores.semServico);
    assert.equal(d.financeiro.aReceberCentavos, 10000, 'só o serviço Yoga vence até o fim do mês; os espelhos vencem em janeiro');
    void c;
  } finally { s.fechar(); }
});

test('dashboard: serviço suspenso ou cancelado não deixa o cliente inadimplente nem entra no a receber', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });
    const k = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, YOGA)).corpo;
    assert.equal((await dash(admin)).contadores.inadimplentes, 1);
    await admin('POST', `/api/contratacoes/${k.id}/suspender`, { versao: k.versao });
    const d = await dash(admin);
    assert.equal(d.contadores.inadimplentes, 0);
    assert.equal(d.financeiro.aReceberCentavos, 0);
  } finally { s.fechar(); }
});

test('dashboard: expira hoje considera o serviço mais urgente do cliente', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });
    await admin('POST', `/api/clientes/${a.id}/contratacoes`, { ...YOGA, primeiroVencimento: '2026-12-08' });
    assert.equal((await dash(admin)).contadores.expiramHoje, 1);
  } finally { s.fechar(); }
});

test('lista de clientes: resumo dos serviços (quantos vivos, pior vencimento, dias) sem mexer no vencimento do cadastro', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });
    const b = await criarCliente(admin, plano, { nome: 'Beto' });
    await admin('POST', `/api/clientes/${a.id}/contratacoes`, YOGA);
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ?").run(b.id);
    const lista = (await admin('GET', '/api/clientes')).corpo;
    const la = lista.find((x) => x.id === a.id);
    const lb = lista.find((x) => x.id === b.id);
    assert.deepEqual([la.servicosAtivos, la.vencimentoServicos, la.diasRestantesServicos, la.vencimento], [2, '2026-12-05', -3, '2027-01-07']);
    assert.deepEqual([lb.servicosAtivos, lb.vencimentoServicos, lb.diasRestantesServicos], [0, null, null]);
    // a resposta de criar/editar também traz o resumo (a tela troca a linha pela resposta)
    const novo = (await admin('POST', '/api/clientes', { nome: 'Dani', produtoId: plano.id })).corpo;
    assert.equal(novo.servicosAtivos, 1);
  } finally { s.fechar(); }
});

// ---------- Duplicado vira aviso ----------
test('duplicado: mesmo contato na mesma empresa avisa e deixa criar; outra empresa não aparece; sem contato não avisa', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const outro = await s.novoUsuario('bia@b.com');
    const planoOutro = await novoProduto(outro, { nome: 'Outro' });
    const um = (await admin('POST', '/api/clientes', { nome: 'Cláudia', produtoId: plano.id, contato: '(11) 91234-5678' }));
    assert.equal(um.status, 201);
    assert.deepEqual(um.corpo.possiveisDuplicados, []);
    const dois = (await admin('POST', '/api/clientes', { nome: 'Cláudia (consultório)', produtoId: plano.id, contato: '11 91234-5678' }));
    assert.equal(dois.status, 201, 'não bloqueia');
    assert.notEqual(dois.corpo.id, um.corpo.id, 'não mescla');
    assert.deepEqual(dois.corpo.possiveisDuplicados, [{ id: um.corpo.id, nome: 'Cláudia' }]);
    const deOutra = (await outro('POST', '/api/clientes', { nome: 'Cláudia', produtoId: planoOutro.id, contato: '(11) 91234-5678' }));
    assert.equal(deOutra.status, 201);
    assert.deepEqual(deOutra.corpo.possiveisDuplicados, [], 'outra empresa é outro cadastro');
    const semContato = (await admin('POST', '/api/clientes', { nome: 'Sem contato', produtoId: plano.id })).corpo;
    assert.deepEqual(semContato.possiveisDuplicados, []);
    // removido não conta como duplicado
    await admin('DELETE', `/api/clientes/${um.corpo.id}`);
    const tres = (await admin('POST', '/api/clientes', { nome: 'Cláudia 3', produtoId: plano.id, contato: '(11) 91234-5678' })).corpo;
    assert.deepEqual(tres.possiveisDuplicados.map((d) => d.id), [dois.corpo.id]);
    // a lista e a edição não carregam o aviso
    assert.equal('possiveisDuplicados' in (await admin('GET', '/api/clientes')).corpo[0], false);
  } finally { s.fechar(); }
});

// ---------- Registrar pagamento do serviço ----------
const pagar = (u, k, corpo = {}) => u('POST', `/api/contratacoes/${k.id}/pagamento`, { versao: k.versao, ...corpo });
const cobs = (s, id) => s.db.prepare('SELECT * FROM cobrancas WHERE contratacao_id = ? ORDER BY id').all(id);

test('pagamento: cria cobrança PAGA do vencimento atual e avança pela regra do serviço (dia fixo não desloca)', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });
    const k = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, { ...YOGA, primeiroVencimento: '2026-12-05', diaFixo: 5 })).corpo;
    const r = await pagar(admin, k);
    assert.equal(r.status, 200);
    assert.equal(r.corpo.contratacao.proximoVencimento, '2027-01-05', 'pagou atrasado: o dia 5 continua sendo o dia 5');
    assert.equal(r.corpo.contratacao.versao, k.versao + 1);
    assert.equal(r.corpo.cobranca.acao, 'paga');
    const [c] = cobs(s, k.id);
    assert.deepEqual([c.estado, c.valor_centavos, c.vencimento_ref, c.cliente_id, c.owner_id === s.db.prepare('SELECT owner_id FROM clientes WHERE id = ?').get(a.id).owner_id], ['PAGA', 10000, '2026-12-05', a.id, true]);
    assert.ok(c.pago_em);
    const h = s.db.prepare("SELECT acao, campo, antes, depois FROM contratacao_historico WHERE contratacao_id = ? AND acao = 'RENOVADA'").all(k.id);
    assert.deepEqual(h.map((x) => ({ ...x })), [{ acao: 'RENOVADA', campo: 'proximo_vencimento', antes: '2026-12-05', depois: '2027-01-05' }]);
  } finally { s.fechar(); }
});

test('pagamento: intervalo de dias atrasado recomeça a contar do dia do pagamento', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });
    const k = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, { ...YOGA, modalidade: 'INTERVALO_DIAS', intervalo: 30, primeiroVencimento: '2026-12-01' })).corpo;
    const r = await pagar(admin, k);
    assert.equal(r.corpo.contratacao.proximoVencimento, '2027-01-07', 'paga em 08/12 → +30 dias');
  } finally { s.fechar(); }
});

test('pagamento: baixa única (duplo clique e duas abas), cobrança pendente vira PAGA sem duplicar', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });
    const k = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, YOGA)).corpo;
    const [r1, r2] = await Promise.all([pagar(admin, k), pagar(admin, k)]);
    assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
    const perdedora = r1.status === 409 ? r1 : r2;
    assert.equal(perdedora.corpo.contratacao.versao, k.versao + 1, 'devolve o estado atual');
    assert.equal(cobs(s, k.id).length, 1);

    // cobrança já gerada (pendente) para o vencimento atual: é ela que vira PAGA
    const k2 = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, { ...YOGA, nomeServico: 'Pilates', primeiroVencimento: '2026-12-20' })).corpo;
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, produto_id, contratacao_id, valor_centavos, vencimento_ref, estado) VALUES ((SELECT owner_id FROM clientes WHERE id = ?), ?, NULL, ?, 7000, '2026-12-20', 'PENDENTE')").run(a.id, a.id, k2.id);
    const r = await pagar(admin, k2);
    assert.equal(r.status, 200);
    const lista = cobs(s, k2.id);
    assert.equal(lista.length, 1, 'não nasce uma segunda');
    assert.deepEqual([lista[0].estado, lista[0].valor_centavos], ['PAGA', 7000], 'o valor combinado na cobrança é preservado');
  } finally { s.fechar(); }
});

test('pagamento: ajuste "só a próxima" vale uma vez; cobrança em revisão e serviços fora de ATIVA/MANUAL são recusados', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });
    const k = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, YOGA)).corpo;
    const ajustado = (await admin('PATCH', `/api/contratacoes/${k.id}`, { versao: k.versao, escopo: 'PROXIMA', valorCentavos: 9000 })).corpo.contratacao;
    const r = await pagar(admin, ajustado);
    assert.equal(cobs(s, k.id)[0].valor_centavos, 9000);
    const seguinte = r.corpo.contratacao;
    const r2 = await pagar(admin, seguinte);
    assert.equal(cobs(s, k.id)[1].valor_centavos, 10000, 'o ajuste não se repete');

    // em revisão manual: não paga por cima
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado) VALUES ((SELECT owner_id FROM clientes WHERE id = ?), ?, ?, 10000, ?, 'REVISAO_MANUAL')").run(a.id, a.id, k.id, r2.corpo.contratacao.proximoVencimento);
    assert.equal((await pagar(admin, r2.corpo.contratacao)).status, 409);

    // espelho do cadastro e suspenso
    const espelho = s.db.prepare("SELECT id, versao FROM contratacoes WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").get(a.id);
    assert.equal((await pagar(admin, espelho)).status, 409);
    const k3 = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, { ...YOGA, nomeServico: 'Susp' })).corpo;
    const susp = (await admin('POST', `/api/contratacoes/${k3.id}/suspender`, { versao: k3.versao })).corpo.contratacao;
    assert.equal((await pagar(admin, susp)).status, 409);
  } finally { s.fechar(); }
});

test('pagamento: pagamento único encerra o serviço; versão e permissão são exigidas; outra empresa recebe 404', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'Ana' });
    const k = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, { ...YOGA, modalidade: 'UNICA', validadeDias: null })).corpo;
    assert.equal((await admin('POST', `/api/contratacoes/${k.id}/pagamento`, {})).status, 400, 'sem versão');
    const outro = await s.novoUsuario('bia@b.com');
    assert.equal((await pagar(outro, k)).status, 404);
    assert.equal((await admin('POST', '/api/contratacoes/abc/pagamento', { versao: 1 })).status, 404);
    const r = await pagar(admin, k);
    assert.equal(r.status, 200);
    assert.equal(r.corpo.contratacao.status, 'ENCERRADA');
    assert.equal(r.corpo.contratacao.proximoVencimento, null);
    assert.equal((await pagar(admin, r.corpo.contratacao)).status, 409, 'encerrado não paga de novo');
  } finally { s.fechar(); }
});

// ---------- Plano-modelo com padrões de recorrência ----------
test('plano-modelo: guarda modalidade/dia/intervalo padrão, valida, e o serviço criado a partir dele herda sem ser alterado depois', async () => {
  const { s, admin } = await cenario();
  try {
    const p = (await admin('POST', '/api/produtos', { nome: 'Quinzenal', valorCentavos: 5000, diasValidade: 15, modalidadePadrao: 'INTERVALO_DIAS', intervaloPadrao: 15 }));
    assert.equal(p.status, 201);
    assert.deepEqual([p.corpo.modalidadePadrao, p.corpo.intervaloPadrao, p.corpo.diaFixoPadrao], ['INTERVALO_DIAS', 15, null]);
    assert.equal((await admin('POST', '/api/produtos', { nome: 'X', valorCentavos: 1, modalidadePadrao: 'NADA' })).status, 400);
    assert.equal((await admin('POST', '/api/produtos', { nome: 'X', valorCentavos: 1, modalidadePadrao: 'DATA_FIXA_MENSAL', diaFixoPadrao: 32 })).status, 400);
    assert.equal((await admin('POST', '/api/produtos', { nome: 'X', valorCentavos: 1, modalidadePadrao: 'INTERVALO_DIAS', intervaloPadrao: 0 })).status, 400);
    assert.equal((await admin('POST', '/api/produtos', { nome: 'X', valorCentavos: 1, modalidadePadrao: 'INTERVALO_DIAS' })).status, 400, 'intervalo é obrigatório para intervalo');
    assert.equal((await admin('POST', '/api/produtos', { nome: 'X', valorCentavos: 1, diaFixoPadrao: 5 })).status, 400, 'dia sem modalidade de data fixa');

    const a = await criarCliente(admin, p.corpo, { nome: 'Ana' });
    const k = (await admin('POST', `/api/clientes/${a.id}/contratacoes`, { produtoId: p.corpo.id, inicio: '2026-12-08', primeiroVencimento: '2026-12-08' })).corpo;
    assert.deepEqual([k.modalidade, k.intervalo, k.valorCentavos], ['INTERVALO_DIAS', 15, 5000]);

    // mudar o plano não mexe no serviço já criado
    const ed = await admin('PUT', `/api/produtos/${p.corpo.id}`, { nome: 'Quinzenal', valorCentavos: 6000, diasValidade: 15, modalidadePadrao: 'INTERVALO_DIAS', intervaloPadrao: 20 });
    assert.equal(ed.status, 200);
    assert.equal(ed.corpo.intervaloPadrao, 20);
    const depois = (await admin('GET', `/api/contratacoes/${k.id}`)).corpo;
    assert.deepEqual([depois.intervalo, depois.valorCentavos], [15, 5000]);

    // limpar os padrões volta ao comportamento antigo
    const limpo = await admin('PUT', `/api/produtos/${p.corpo.id}`, { nome: 'Quinzenal', valorCentavos: 6000, diasValidade: 15 });
    assert.deepEqual([limpo.corpo.modalidadePadrao, limpo.corpo.intervaloPadrao], [null, null]);
  } finally { s.fechar(); }
});
