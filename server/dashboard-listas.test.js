import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente, definirVencimento } from './test-utils.js';

// U2: listas do dashboard. Cada cartão (total / inadimplentes / ativos / expiram hoje) abre uma lista que usa AS MESMAS definições do
// contador (services/metricas.js): o número do cartão tem que bater com a lista (clientes distintos), em todos os casos de borda.
const AGORA = new Date('2026-11-20T15:00:00Z'); // 12:00 em São Paulo (hoje = 2026-11-20)
const lista = async (u, tipo) => (await u('GET', `/api/dashboard/lista?tipo=${tipo}`));
const YOGA = (extra = {}) => ({ nomeServico: 'Yoga', valorCentavos: 8000, inicio: '2026-11-01', primeiroVencimento: '2026-11-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10, ...extra });

async function cenario() {
  const s = await subir(() => AGORA);
  const admin = await s.novoUsuario('ana@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const novo = async (nome, vencimento, contato = '(11) 91234-5678') => { const c = await criarCliente(admin, plano, { nome, contato }); if (vencimento) definirVencimento(s, c.id, vencimento); return c; };
  return { s, admin, plano, novo };
}
const distintos = (linhas) => new Set(linhas.map((l) => l.clienteId)).size;

test('número do cartão = lista, para os 4 tipos, com bordas (vence hoje, ontem, amanhã, sem vencimento, suspenso, cancelado, removido)', async () => {
  const { s, admin, novo } = await cenario();
  try {
    const hoje = await novo('Vence Hoje', '2026-11-20', '(11) 91000-0001');
    const ontem = await novo('Venceu Ontem', '2026-11-19', '(11) 91000-0002');
    const antigo = await novo('Venceu Faz Tempo', '2026-10-01', '(11) 91000-0003');
    const amanha = await novo('Vence Amanhã', '2026-11-21', '(11) 91000-0004');
    const futuro = await novo('Vence Longe', '2026-12-30', '(11) 91000-0005');
    const suspenso = await novo('Suspenso Vencido', '2026-11-01', '(11) 91000-0006');
    const removido = await novo('Removido Vencido', '2026-11-01', '(11) 91000-0007');
    const cancelado = await novo('Cancelado Vencido', '2026-11-01', '(11) 91000-0008');
    s.db.prepare("UPDATE contratacoes SET status = 'SUSPENSA' WHERE cliente_id = ?").run(suspenso.id);
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ?").run(cancelado.id);
    s.db.prepare('UPDATE clientes SET excluido_em = ? WHERE id = ?').run(AGORA.toISOString(), removido.id);
    void ontem; void antigo; void amanha; void futuro; void hoje;

    const d = (await admin('GET', '/api/dashboard')).corpo.contadores;
    const t = (await lista(admin, 'total')).corpo;
    const i = (await lista(admin, 'inadimplentes')).corpo;
    const a = (await lista(admin, 'ativos')).corpo;
    const e = (await lista(admin, 'expiram-hoje')).corpo;
    assert.deepEqual([t.linhas.length, distintos(i.linhas), distintos(a.linhas), distintos(e.linhas)], [d.total, d.inadimplentes, d.ativos, d.expiramHoje]);
    assert.deepEqual([d.total, d.inadimplentes, d.ativos, d.expiramHoje, d.semServico], [7, 2, 3, 1, 2]);
    assert.deepEqual(t.linhas.map((l) => l.nome).sort(), ['Cancelado Vencido', 'Suspenso Vencido', 'Venceu Faz Tempo', 'Venceu Ontem', 'Vence Amanhã', 'Vence Hoje', 'Vence Longe'].sort());
    assert.deepEqual(i.linhas.map((l) => l.nome).sort(), ['Venceu Faz Tempo', 'Venceu Ontem']);
    assert.deepEqual(a.linhas.map((l) => l.nome).sort(), ['Vence Amanhã', 'Vence Hoje', 'Vence Longe']);
    assert.deepEqual(e.linhas.map((l) => l.nome), ['Vence Hoje']);
    // quem está suspenso/cancelado/removido nunca aparece como inadimplente ou ativo
    for (const x of [i, a, e]) assert.ok(!x.linhas.some((l) => /Suspenso|Cancelado|Removido/.test(l.nome)));
    assert.equal(t.hoje, '2026-11-20');
  } finally { s.fechar(); }
});

test('total: nome, WhatsApp, nº de serviços vivos, status e próximo vencimento (o mais próximo entre os serviços)', async () => {
  const { s, admin, novo } = await cenario();
  try {
    const c = await novo('Cláudia', '2026-11-25', '(11) 91234-5678');
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ primeiroVencimento: '2026-12-10' }));
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Dança', valorCentavos: 5000, primeiroVencimento: '2026-11-24', diaFixo: 24 }));
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Pilates', primeiroVencimento: '2026-12-05', diaFixo: 5 }));
    const cancel = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Antigo', primeiroVencimento: '2026-11-22', diaFixo: 22 }))).corpo;
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE id = ?").run(cancel.id);
    const sem = await novo('Sem Nada', null, null);
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ?").run(sem.id);
    const t = (await lista(admin, 'total')).corpo.linhas;
    const l = t.find((x) => x.nome === 'Cláudia');
    assert.deepEqual([l.contato, l.servicos, l.proximoVencimento, l.status], ['+5511912345678', 3, '2026-11-24', 'ATIVO']);
    const s2 = t.find((x) => x.nome === 'Sem Nada');
    assert.deepEqual([s2.contato, s2.servicos, s2.proximoVencimento, s2.status], [null, 0, null, 'SEM_SERVICO']);
    assert.deepEqual(Object.keys(l).sort(), ['clienteId', 'contato', 'nome', 'proximoVencimento', 'servicos', 'status']);
  } finally { s.fechar(); }
});

test('inadimplentes: uma linha por SERVIÇO vencido com valor pendente, vencimento, dias de atraso e status da cobrança; pago/cancelado/suspenso fora', async () => {
  const { s, admin, novo } = await cenario();
  try {
    const c = await novo('Cláudia', '2026-12-30');
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
    const musc = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Musculação', valorCentavos: 10000, primeiroVencimento: '2026-11-10' }))).corpo;
    const yoga = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Yoga', valorCentavos: 8000, primeiroVencimento: '2026-11-15', diaFixo: 15 }))).corpo;
    const danca = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Dança', valorCentavos: 5000, primeiroVencimento: '2026-12-15', diaFixo: 15 }))).corpo;
    const susp = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Suspenso', primeiroVencimento: '2026-11-01', diaFixo: 1 }))).corpo;
    s.db.prepare("UPDATE contratacoes SET status = 'SUSPENSA' WHERE id = ?").run(susp.id);
    // Musculação tem cobrança PENDENTE gerada; Yoga ainda não tem cobrança; um ajuste "só a próxima" muda o valor da Yoga
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, produto_id, valor_centavos, vencimento_ref, estado) SELECT owner_id, cliente_id, id, produto_id, 10000, '2026-11-10', 'PENDENTE' FROM contratacoes WHERE id = ?").run(musc.id);
    s.db.prepare("INSERT INTO contratacao_ajustes (owner_id, contratacao_id, valor_centavos, criado_em) SELECT owner_id, id, 7500, '2026-11-01T00:00:00Z' FROM contratacoes WHERE id = ?").run(yoga.id);
    void danca;
    // a Musculação também tem um ajuste aberto: a COBRANÇA já gerada manda no valor; e um serviço que vence HOJE não é atraso
    s.db.prepare("INSERT INTO contratacao_ajustes (owner_id, contratacao_id, valor_centavos, criado_em) SELECT owner_id, id, 9000, '2026-11-01T00:00:00Z' FROM contratacoes WHERE id = ?").run(musc.id);
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Hoje', primeiroVencimento: '2026-11-20', diaFixo: 20 }));
    const i = (await lista(admin, 'inadimplentes')).corpo;
    assert.deepEqual(i.linhas.map((l) => l.servico), ['Musculação', 'Yoga'], 'ordenado pelo vencimento mais antigo; Dança (futura) e Suspenso ficam de fora');
    const [m, y] = i.linhas;
    assert.deepEqual({ ...m, clienteId: undefined, servicoId: undefined }, { clienteId: undefined, servicoId: undefined, nome: 'Cláudia', servico: 'Musculação', valorCentavos: 10000, vencimento: '2026-11-10', diasAtraso: 10, statusCobranca: 'PENDENTE' });
    assert.deepEqual([y.valorCentavos, y.vencimento, y.diasAtraso, y.statusCobranca], [7500, '2026-11-15', 5, 'SEM_COBRANCA'], 'sem cobrança gerada: usa o ajuste/valor do serviço');
  } finally { s.fechar(); }
});

test('expiram hoje: só os serviços que vencem HOJE, com status do serviço e situação do pagamento', async () => {
  const { s, admin, novo } = await cenario();
  try {
    const c = await novo('Cláudia', '2026-12-30');
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
    const a = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Yoga', primeiroVencimento: '2026-11-20', diaFixo: 20 }))).corpo;
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Dança', primeiroVencimento: '2026-11-25', diaFixo: 25 }));
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, produto_id, valor_centavos, vencimento_ref, estado) SELECT owner_id, cliente_id, id, produto_id, 8000, '2026-11-20', 'PENDENTE' FROM contratacoes WHERE id = ?").run(a.id);
    const e = (await lista(admin, 'expiram-hoje')).corpo;
    assert.equal(e.linhas.length, 1);
    const l = e.linhas[0];
    assert.deepEqual([l.nome, l.servico, l.dataExpiracao, l.statusServico, l.situacaoPagamento], ['Cláudia', 'Yoga', '2026-11-20', 'ATIVA', 'PENDENTE']);
    s.db.prepare('DELETE FROM cobrancas').run();
    assert.equal((await lista(admin, 'expiram-hoje')).corpo.linhas[0].situacaoPagamento, 'SEM_COBRANCA');
  } finally { s.fechar(); }
});

test('ativos: clientes com serviço vivo e vencimento hoje ou depois (ou sem vencimento), com os serviços ativos', async () => {
  const { s, admin, novo } = await cenario();
  try {
    const c = await novo('Cláudia', '2026-11-22');
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ nomeServico: 'Yoga', primeiroVencimento: '2026-12-10' }));
    const a = (await lista(admin, 'ativos')).corpo.linhas;
    assert.equal(a.length, 1);
    assert.deepEqual([a[0].nome, a[0].servicos, a[0].proximoVencimento, a[0].status], ['Cláudia', 2, '2026-11-22', 'ATIVO']);
    assert.equal(a[0].nomesServicos.length, 2);
    assert.ok(a[0].nomesServicos.includes('Yoga'));
    void c;
  } finally { s.fechar(); }
});

test('segurança: operador não vê dinheiro nas listas; outra empresa nunca aparece; tipo inválido = 400; sem login = 401', async () => {
  const { s, admin, novo } = await cenario();
  try {
    const c = await novo('Cláudia', '2026-11-10');
    const outro = await s.novoUsuario('bia@b.com');
    const planoB = await novoProduto(outro, { nome: 'Mensal B', valorCentavos: 3000, diasValidade: 30 });
    const cb = await criarCliente(outro, planoB, { nome: 'Cliente da Bia', contato: '(11) 97777-0000' });
    definirVencimento(s, cb.id, '2026-11-01');
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    const comDinheiro = (await lista(admin, 'inadimplentes')).corpo.linhas;
    assert.ok(comDinheiro.every((l) => Number.isInteger(l.valorCentavos)));
    const semDinheiro = (await lista(op, 'inadimplentes')).corpo.linhas;
    assert.equal(semDinheiro.length, comDinheiro.length);
    assert.ok(semDinheiro.every((l) => l.valorCentavos === null), 'operador recebe o valor como null');
    for (const tipo of ['total', 'inadimplentes', 'ativos', 'expiram-hoje']) assert.ok(!JSON.stringify((await lista(admin, tipo)).corpo).includes('Cliente da Bia'), tipo);
    assert.equal((await lista(admin, 'lixo')).status, 400);
    assert.equal((await admin('GET', '/api/dashboard/lista')).status, 400);
    assert.equal((await fetch(`${s.base}/api/dashboard/lista?tipo=total`)).status, 401);
    void c;
  } finally { s.fechar(); }
});

test('conta vazia: listas vazias, sem erro', async () => {
  const { s, admin } = await cenario();
  try {
    for (const tipo of ['total', 'inadimplentes', 'ativos', 'expiram-hoje']) { const r = await lista(admin, tipo); assert.equal(r.status, 200); assert.deepEqual(r.corpo.linhas, []); }
  } finally { s.fechar(); }
});

test('cortesia: o serviço em período de cortesia (1º período grátis) não é inadimplente e a lista bate com o contador', async () => {
  const { s, admin, novo } = await cenario();
  try {
    const c = await novo('Cláudia', '2026-12-30');
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
    const r = await admin('POST', `/api/clientes/${c.id}/contratacoes`, YOGA({ periodoInicial: 'CORTESIA', inicio: '2026-11-01', primeiroVencimento: '2026-11-10' }));
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const d = (await admin('GET', '/api/dashboard')).corpo.contadores;
    const i = (await lista(admin, 'inadimplentes')).corpo.linhas;
    assert.deepEqual([d.inadimplentes, i.length], [0, 0]);
    assert.equal(d.ativos, 1);
    assert.equal((await lista(admin, 'ativos')).corpo.linhas.length, 1);
  } finally { s.fechar(); }
});
