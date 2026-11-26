import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente } from './test-utils.js';

// T29b: lista de cobranças da empresa, por serviço e ciclo. Só quem vê financeiro (tem valores). Filtros por situação (inclui
// "substituída" como histórico), cliente, serviço e busca; paginada; resumo por situação; isolada por empresa.
const clock = { agora: new Date('2026-12-08T15:00:00Z') };
const relogio = () => clock.agora;
const YOGA = { nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10 };

async function cenario() {
  const s = await subir(relogio);
  const admin = await s.novoUsuario('ana@b.com');
  const outro = await s.novoUsuario('bia@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const claudia = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
  const beto = await criarCliente(admin, plano, { nome: 'Beto' });
  const yoga = (await admin('POST', `/api/clientes/${claudia.id}/contratacoes`, YOGA)).corpo;
  const dono = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  const inserir = (campos) => {
    const c = { owner_id: dono, cliente_id: claudia.id, contratacao_id: yoga.id, valor_centavos: 10000, vencimento_ref: '2026-12-10', estado: 'PENDENTE', ciclo: 1, periodo_inicio: '2026-12-01', periodo_fim: '2026-12-31', ...campos };
    const nomes = Object.keys(c);
    return Number(s.db.prepare(`INSERT INTO cobrancas (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`).run(...Object.values(c)).lastInsertRowid);
  };
  return { s, admin, outro, plano, claudia, beto, yoga, dono, inserir };
}
const lista = async (u, q = '') => (await u('GET', `/api/cobrancas${q}`)).corpo;

test('lista: por serviço e ciclo, mais recentes primeiro, com tudo que a tela precisa e nada de dado pessoal extra', async () => {
  const { s, admin, claudia, yoga, inserir } = await cenario();
  try {
    // a paga (vencimento mais antigo) é criada ANTES: a ordem por id seria a inversa da ordem por vencimento
    const paga = inserir({ vencimento_ref: '2026-12-10', estado: 'PAGA', pago_em: '2026-12-09T12:00:00.000Z' });
    const pend = inserir({ vencimento_ref: '2027-01-10', ciclo: 2, periodo_inicio: '2027-01-10', periodo_fim: '2027-02-09' });
    const r = await lista(admin);
    assert.deepEqual(r.itens.map((c) => c.id), [pend, paga], 'vencimento mais novo primeiro');
    const c = r.itens[0];
    assert.deepEqual(
      [c.clienteId, c.clienteNome, c.contratacaoId, c.servico, c.valorCentavos, c.vencimento, c.estado, c.ciclo, c.periodoInicio, c.periodoFim, c.canceladaMotivo, c.substituidaPor, c.pagoEm],
      [claudia.id, 'Cláudia', yoga.id, 'Yoga', 10000, '2027-01-10', 'PENDENTE', 2, '2027-01-10', '2027-02-09', null, null, null],
    );
    assert.equal(r.itens[1].pagoEm, '2026-12-09T12:00:00.000Z');
    assert.equal(r.total, 2);
    const texto = JSON.stringify(r);
    assert.ok(!texto.includes('91234') && !/contato|hash/i.test(texto), 'a lista não carrega contato do cliente');
    // cobrança sem serviço (legado): usa o nome do plano
    const legado = s.db.prepare("SELECT produto_id FROM clientes WHERE id = ?").get(claudia.id).produto_id;
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, produto_id, valor_centavos, vencimento_ref, estado, pago_em) SELECT owner_id, id, produto_id, 3000, '2026-10-01', 'PAGA', '2026-10-01T10:00:00.000Z' FROM clientes WHERE id = ?").run(claudia.id);
    const semServico = (await lista(admin)).itens.find((x) => x.vencimento === '2026-10-01');
    assert.deepEqual([semServico.contratacaoId, semServico.servico], [null, 'Mensal']);
    void legado;
  } finally { s.fechar(); }
});

test('filtros: situação (inclui substituída como histórico), cliente, serviço e busca por nome do cliente ou do serviço', async () => {
  const { s, admin, claudia, beto, yoga, inserir } = await cenario();
  try {
    const pend = inserir({ vencimento_ref: '2027-01-10' });
    const paga = inserir({ estado: 'PAGA', pago_em: '2026-12-09T12:00:00.000Z', vencimento_ref: '2026-12-10' });
    const exp = inserir({ estado: 'EXPIRADA', vencimento_ref: '2026-11-10' });
    const rev = inserir({ estado: 'REVISAO_MANUAL', vencimento_ref: '2027-02-10' });
    const sub = inserir({ estado: 'CANCELADA', cancelada_motivo: 'SUBSTITUIDA', vencimento_ref: '2027-03-10' });
    const susp = inserir({ estado: 'CANCELADA', cancelada_motivo: 'SUSPENSAO', vencimento_ref: '2027-04-10' });
    const novaDe = inserir({ vencimento_ref: '2027-03-10', ciclo: 3 });
    s.db.prepare('UPDATE cobrancas SET substituida_por = ? WHERE id = ?').run(novaDe, sub);
    const doBeto = inserir({ cliente_id: beto.id, contratacao_id: null, produto_id: null, valor_centavos: 5000, vencimento_ref: '2027-05-10' });
    void doBeto;

    const ids = async (q) => (await lista(admin, q)).itens.map((c) => c.id).sort((a, b) => a - b);
    assert.deepEqual(await ids('?estado=PENDENTE'), [pend, novaDe, doBeto].sort((a, b) => a - b));
    assert.deepEqual(await ids('?estado=PAGA'), [paga]);
    assert.deepEqual(await ids('?estado=EXPIRADA'), [exp]);
    assert.deepEqual(await ids('?estado=REVISAO_MANUAL'), [rev]);
    assert.deepEqual(await ids('?estado=CANCELADA'), [sub, susp].sort((a, b) => a - b), 'canceladas incluem as substituídas');
    assert.deepEqual(await ids('?estado=SUBSTITUIDA'), [sub], 'substituída é um filtro próprio (histórico)');
    const item = (await lista(admin, '?estado=SUBSTITUIDA')).itens[0];
    assert.deepEqual([item.estado, item.canceladaMotivo, item.substituidaPor], ['CANCELADA', 'SUBSTITUIDA', novaDe]);
    assert.deepEqual(await ids(`?clienteId=${beto.id}`), [doBeto]);
    assert.equal((await ids(`?contratacaoId=${yoga.id}`)).length, 7);
    assert.deepEqual(await ids(`?clienteId=${claudia.id}&estado=PAGA`), [paga]);
    assert.deepEqual(await ids('?q=beto'), [doBeto], 'busca pelo nome do cliente, sem diferenciar maiúsculas');
    assert.equal((await ids('?q=yoga')).length, 7, 'busca pelo nome do serviço');
    assert.deepEqual(await ids('?q=nada-assim'), []);
    assert.equal((await lista(admin, '?q=%25')).total, 0, '% e _ são texto comum, não coringa');
  } finally { s.fechar(); }
});

test('resumo por situação (sempre da empresa toda, ignora filtros) e paginação com total', async () => {
  const { s, admin, inserir } = await cenario();
  try {
    for (let i = 0; i < 7; i += 1) inserir({ vencimento_ref: `2027-0${1 + (i % 9)}-10`, ciclo: i + 1, valor_centavos: 1000 * (i + 1) });
    inserir({ estado: 'PAGA', pago_em: '2026-12-09T12:00:00.000Z', vencimento_ref: '2026-12-10', valor_centavos: 500 });
    const r = await lista(admin, '?estado=PAGA&limite=3');
    assert.deepEqual(r.resumo.PENDENTE, { quantidade: 7, valorCentavos: 28000 });
    assert.deepEqual(r.resumo.PAGA, { quantidade: 1, valorCentavos: 500 });
    assert.deepEqual(r.resumo.EXPIRADA, { quantidade: 0, valorCentavos: 0 });
    assert.deepEqual(Object.keys(r.resumo).sort(), ['CANCELADA', 'EXPIRADA', 'PAGA', 'PENDENTE', 'REVISAO_MANUAL']);
    const p1 = await lista(admin, '?limite=3&pagina=1');
    const p2 = await lista(admin, '?limite=3&pagina=2');
    const p3 = await lista(admin, '?limite=3&pagina=3');
    assert.deepEqual([p1.itens.length, p2.itens.length, p3.itens.length, p1.total], [3, 3, 2, 8]);
    assert.equal(new Set([...p1.itens, ...p2.itens, ...p3.itens].map((c) => c.id)).size, 8, 'sem repetir nem pular');
    assert.equal((await lista(admin, '?limite=3&pagina=4')).itens.length, 0);
    for (const q of ['?limite=0', '?limite=101', '?limite=x', '?pagina=0', '?pagina=-1', '?estado=QUALQUER', '?clienteId=abc', '?contratacaoId=1e3', `?q=${'a'.repeat(81)}`]) {
      assert.equal((await admin('GET', `/api/cobrancas${q}`)).status, 400, q);
    }
  } finally { s.fechar(); }
});

test('isolamento e permissão: outra empresa não vê nada; operador (sem financeiro) é barrado; sem login 401', async () => {
  const { s, admin, outro, claudia, inserir } = await cenario();
  try {
    inserir({});
    assert.deepEqual((await lista(outro)).itens, []);
    assert.equal((await lista(outro)).total, 0);
    assert.deepEqual((await lista(outro)).resumo.PENDENTE, { quantidade: 0, valorCentavos: 0 });
    assert.deepEqual((await lista(outro, `?clienteId=${claudia.id}`)).itens, [], 'filtrar por cliente alheio não vaza');
    assert.equal((await lista(admin)).itens.length, 1);
    await admin('POST', '/api/equipe', { nome: 'Operador Um', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await op('GET', '/api/cobrancas')).status, 403);
    const sem = await s.entrar('x@y.com', 'nada-nada-1');
    assert.equal((await sem('GET', '/api/cobrancas')).status, 401);
  } finally { s.fechar(); }
});
