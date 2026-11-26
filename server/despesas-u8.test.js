import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrar } from './db.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';

// U8: despesas gerais × despesas vinculadas a cliente/serviço, novas categorias e descrição opcional. Nada do que existia se perde;
// custos do plano nunca viram despesas (não há dupla contagem).
const AGORA = new Date('2026-11-20T15:00:00Z');
const SVC = (extra = {}) => ({ nomeServico: 'Musculação', valorCentavos: 10000, inicio: '2026-11-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10, ...extra });
const desp = (u, extra = {}) => u('POST', '/api/despesas', { descricao: 'Energia elétrica', valorCentavos: 50000, data: '2026-11-18', categoria: 'energia', ...extra });

async function cenario() {
  const s = await subir(() => AGORA);
  const admin = await s.novoUsuario('ana@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const c = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
  s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
  const musc = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC())).corpo;
  const yoga = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Yoga', valorCentavos: 8000, primeiroVencimento: '2026-12-20', diaFixo: 20 }))).corpo;
  return { s, admin, plano, c, musc, yoga };
}

test('migração 028: despesas antigas (todas as categorias, inclusive removidas) são preservadas linha a linha; colunas novas ficam vazias', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-desp-'));
  const reais = path.join(import.meta.dirname, 'migrations', 'privado');
  for (const f of fs.readdirSync(reais).filter((n) => n.endsWith('.sql') && n < '028')) fs.copyFileSync(path.join(reais, f), path.join(pasta, f));
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrar(db, pasta);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana', 'a@b.com', 'h')").run();
  const ins = db.prepare('INSERT INTO despesas (owner_id, descricao, valor_centavos, data, categoria, excluida_em) VALUES (1, ?, ?, ?, ?, ?)');
  const antes = [['Servidor', 4990, '2026-11-01', 'servidor', null], ['Anúncio', 10000, '2026-11-05', 'marketing', null], ['Taxa', 250, '2026-10-30', 'taxas', null], ['Salário', 90000, '2026-11-10', 'pessoal', null], ['Outra', 1, '2026-11-11', 'outros', null], ['Apagada', 777, '2026-11-12', 'outros', '2026-11-13T10:00:00Z']];
  for (const a of antes) ins.run(...a);
  const foto = () => db.prepare('SELECT id, owner_id, descricao, valor_centavos, data, categoria, excluida_em FROM despesas ORDER BY id').all().map((x) => ({ ...x }));
  const antigas = foto();
  assert.equal(antigas.length, 6);
  const novas = migrar(db);
  assert.ok(novas.includes('028_despesas_vinculo.sql'));
  assert.deepEqual(foto(), antigas, 'nada mudou nas linhas antigas');
  assert.equal(db.prepare('SELECT SUM(valor_centavos) s FROM despesas WHERE excluida_em IS NULL').get().s, 4990 + 10000 + 250 + 90000 + 1);
  const l = db.prepare('SELECT detalhes, cliente_id, contratacao_id FROM despesas WHERE id = 1').get();
  assert.deepEqual({ ...l }, { detalhes: null, cliente_id: null, contratacao_id: null });
  // e as novas categorias já valem; categoria inválida continua barrada pelo banco
  db.prepare("INSERT INTO despesas (owner_id, descricao, valor_centavos, data, categoria) VALUES (1, 'Luz', 100, '2026-11-01', 'energia')").run();
  assert.throws(() => db.prepare("INSERT INTO despesas (owner_id, descricao, valor_centavos, data, categoria) VALUES (1, 'x', 100, '2026-11-01', 'inventada')").run(), /CHECK|constraint/i);
  assert.deepEqual(migrar(db), [], 'idempotente');
});

test('categorias: as antigas continuam e as novas (energia, água, internet, aluguel, manutenção, equipamentos, geral) passam; inválida é recusada; detalhes opcional', async () => {
  const { s, admin } = await cenario();
  try {
    for (const categoria of ['servidor', 'marketing', 'taxas', 'pessoal', 'outros', 'energia', 'agua', 'internet', 'aluguel', 'manutencao', 'equipamentos', 'geral']) {
      const r = await desp(admin, { categoria, descricao: `Despesa ${categoria}` });
      assert.equal(r.status, 201, `${categoria}: ${JSON.stringify(r.corpo)}`);
    }
    for (const categoria of ['inventada', '', null, 5, 'ENERGIA']) assert.equal((await desp(admin, { categoria })).status, 400, String(categoria));
    const c = (await desp(admin, { detalhes: '  Conta de outubro, vencimento dia 10  ' })).corpo;
    assert.deepEqual([c.descricao, c.detalhes, c.categoria, c.tipo, c.clienteId, c.contratacaoId], ['Energia elétrica', 'Conta de outubro, vencimento dia 10', 'energia', 'GERAL', null, null]);
    assert.equal((await desp(admin, { detalhes: '' })).corpo.detalhes, null);
    assert.equal((await desp(admin, { detalhes: 'x'.repeat(301) })).status, 400);
    assert.equal((await desp(admin, { detalhes: 'a\u0007b' })).status, 400);
    assert.equal((await desp(admin, { detalhes: 5 })).status, 400);
    const lista = (await admin('GET', '/api/despesas')).corpo;
    assert.equal(lista.length, 14);
    assert.ok(lista.every((d) => ['GERAL', 'VINCULADA'].includes(d.tipo)));
  } finally { s.fechar(); }
});

test('vínculo: cliente e/ou serviço da própria empresa; o serviço define o cliente; combinação errada, outra empresa e removido são recusados', async () => {
  const { s, admin, c, musc, yoga } = await cenario();
  try {
    const geral = (await desp(admin, { descricao: 'Aluguel', categoria: 'aluguel', valorCentavos: 200000 })).corpo;
    assert.equal(geral.tipo, 'GERAL');
    const doCliente = (await desp(admin, { descricao: 'Brinde', categoria: 'outros', valorCentavos: 1500, clienteId: c.id })).corpo;
    assert.deepEqual([doCliente.tipo, doCliente.clienteId, doCliente.clienteNome, doCliente.contratacaoId], ['VINCULADA', c.id, 'Cláudia', null]);
    const doServico = await desp(admin, { descricao: 'Revisão dos equipamentos', categoria: 'manutencao', valorCentavos: 1000, contratacaoId: musc.id });
    assert.equal(doServico.status, 201, JSON.stringify(doServico.corpo));
    assert.deepEqual([doServico.corpo.tipo, doServico.corpo.clienteId, doServico.corpo.clienteNome, doServico.corpo.contratacaoId, doServico.corpo.servicoNome], ['VINCULADA', c.id, 'Cláudia', musc.id, 'Musculação']);
    // serviço + cliente certos
    assert.equal((await desp(admin, { clienteId: c.id, contratacaoId: yoga.id })).status, 201);
    // outro cliente com o serviço da Cláudia
    const outroCliente = await criarCliente(admin, { id: (await admin('GET', '/api/produtos')).corpo[0].id }, { nome: 'Rita' });
    const r = await desp(admin, { clienteId: outroCliente.id, contratacaoId: musc.id });
    assert.equal(r.status, 400);
    assert.match(r.corpo.erro, /não é deste cliente/i);
    // inexistentes, tipos errados e outra empresa
    for (const extra of [{ clienteId: 99999 }, { contratacaoId: 99999 }, { clienteId: 'abc' }, { contratacaoId: 1.5 }, { clienteId: -1 }, { clienteId: 0 }]) assert.equal((await desp(admin, extra)).status, 400, JSON.stringify(extra));
    const outro = await s.novoUsuario('bia@b.com');
    const planoB = await novoProduto(outro, { nome: 'B', valorCentavos: 100, diasValidade: 30 });
    const cb = await criarCliente(outro, planoB, { nome: 'Da Bia' });
    const kb = s.db.prepare('SELECT id FROM contratacoes WHERE cliente_id = ?').get(cb.id).id;
    const x = await desp(admin, { clienteId: cb.id });
    assert.equal(x.status, 400);
    assert.match(x.corpo.erro, /Cliente não encontrado/);
    assert.equal((await desp(admin, { contratacaoId: kb })).status, 400);
    // cliente removido não recebe despesa nova (as antigas continuam ligadas)
    s.db.prepare('UPDATE clientes SET excluido_em = ? WHERE id = ?').run(AGORA.toISOString(), outroCliente.id);
    assert.equal((await desp(admin, { clienteId: outroCliente.id })).status, 400);
    // o banco também recusa (SQL direto)
    const dono = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    assert.throws(() => s.db.prepare("INSERT INTO despesas (owner_id, descricao, valor_centavos, data, categoria, cliente_id) VALUES (?, 'x', 1, '2026-11-01', 'outros', ?)").run(dono, cb.id), /fora da empresa/i);
    assert.throws(() => s.db.prepare("INSERT INTO despesas (owner_id, descricao, valor_centavos, data, categoria, cliente_id, contratacao_id) VALUES (?, 'x', 1, '2026-11-01', 'outros', ?, ?)").run(dono, outroCliente.id, musc.id), /fora da empresa|nao e do cliente/i);
    // lista: nomes de cliente e serviço; geral sem vínculo
    const lista = (await admin('GET', '/api/despesas')).corpo;
    assert.equal(lista.find((d) => d.descricao === 'Aluguel').clienteNome, null);
    assert.equal(lista.find((d) => d.descricao === 'Revisão dos equipamentos').servicoNome, 'Musculação');
    // vínculo sobrevive à remoção lógica do cliente (histórico)
    s.db.prepare('UPDATE clientes SET excluido_em = ? WHERE id = ?').run(AGORA.toISOString(), c.id);
    assert.equal((await admin('GET', '/api/despesas')).corpo.find((d) => d.descricao === 'Brinde').tipo, 'VINCULADA');
  } finally { s.fechar(); }
});

test('contabilização: o resumo do dashboard soma gerais + vinculadas UMA vez; custos do plano NÃO viram despesas', async () => {
  const { s, admin, c, musc } = await cenario();
  try {
    await desp(admin, { descricao: 'Aluguel', categoria: 'aluguel', valorCentavos: 200000 });
    await desp(admin, { descricao: 'Revisão', categoria: 'manutencao', valorCentavos: 1000, contratacaoId: musc.id });
    const fin = () => admin('GET', '/api/dashboard').then((r) => r.corpo.financeiro);
    assert.equal((await fin()).despesasCentavos, 201000);
    // plano com custo pago por um serviço: despesas e dashboard continuam iguais (o custo entra só pelo snapshot da cobrança)
    const plano = (await novoProduto(admin, { nome: 'Com custo', valorCentavos: 9000, diasValidade: 30, custos: [{ nome: 'Material', valorCentavos: 700 }] }));
    const k = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Pilates', produtoId: plano.id, primeiroVencimento: '2026-12-05', diaFixo: 5 }))).corpo;
    assert.equal((await admin('POST', `/api/contratacoes/${k.id}/pagamento`, { versao: k.versao })).status, 200);
    assert.equal(s.db.prepare("SELECT custo_centavos FROM cobrancas WHERE contratacao_id = ?").get(k.id).custo_centavos, 700);
    assert.equal((await admin('GET', '/api/despesas')).corpo.length, 2, 'nenhuma despesa foi criada pelo custo do plano');
    assert.equal((await fin()).despesasCentavos, 201000);
    // remover uma despesa tira do resumo
    const id = (await admin('GET', '/api/despesas')).corpo.find((d) => d.descricao === 'Revisão').id;
    assert.equal((await admin('DELETE', `/api/despesas/${id}`)).status, 204);
    assert.equal((await fin()).despesasCentavos, 200000);
  } finally { s.fechar(); }
});

test('permissão: operador não vê nem lança despesas (nem vinculadas); sem login = 401', async () => {
  const { s, admin, c } = await cenario();
  try {
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    assert.equal((await op('GET', '/api/despesas')).status, 403);
    assert.equal((await desp(op, { clienteId: c.id })).status, 403);
    assert.equal((await fetch(`${s.base}/api/despesas`)).status, 401);
  } finally { s.fechar(); }
});
