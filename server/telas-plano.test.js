import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto } from './test-utils.js';

// U4: limite de telas definido no PLANO. Vazio = sem limite (planos existentes não mudam). O servidor valida ao criar/editar cliente
// e na importação CSV; clientes já cadastrados acima de um limite novo nunca são alterados nem bloqueados em edições que não mexem em telas/plano.
async function cenario() {
  const s = await subir();
  const admin = await s.novoUsuario('ana@b.com');
  const dono = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  const basico = await novoProduto(admin, { nome: 'Básico', limiteTelas: 2 });
  const premium = await novoProduto(admin, { nome: 'Premium', limiteTelas: 4 });
  const livre = await novoProduto(admin, { nome: 'Livre' }); // sem limite
  return { s, admin, dono, basico, premium, livre };
}
const cli = (admin, plano, telas, extra = {}) => admin('POST', '/api/clientes', { nome: 'Cláudia', produtoId: plano.id, telas, ...extra });

test('plano: limiteTelas opcional (1 a 99); ausente = sem limite; PUT sem o campo MANTÉM; null remove; inválido é recusado', async () => {
  const { s, admin, basico, livre } = await cenario();
  try {
    assert.equal(basico.limiteTelas, 2);
    assert.equal(livre.limiteTelas, null, 'plano criado sem o campo = sem limite');
    const lista = (await admin('GET', '/api/produtos')).corpo;
    assert.deepEqual(lista.map((p) => [p.nome, p.limiteTelas]).sort(), [['Básico', 2], ['Livre', null], ['Premium', 4]]);
    // PUT que não manda limiteTelas não pode apagar o limite que já existe
    const sem = await admin('PUT', `/api/produtos/${basico.id}`, { nome: 'Básico', valorCentavos: 2990, diasValidade: 30 });
    assert.equal(sem.status, 200);
    assert.equal(sem.corpo.limiteTelas, 2);
    // alterar
    assert.equal((await admin('PUT', `/api/produtos/${basico.id}`, { nome: 'Básico', valorCentavos: 2990, diasValidade: 30, limiteTelas: 3 })).corpo.limiteTelas, 3);
    // remover só explicitamente
    assert.equal((await admin('PUT', `/api/produtos/${basico.id}`, { nome: 'Básico', valorCentavos: 2990, diasValidade: 30, limiteTelas: null })).corpo.limiteTelas, null);
    for (const ruim of [0, -1, 100, 1.5, '3', true, []]) {
      const r = await admin('POST', '/api/produtos', { nome: 'X', valorCentavos: 100, limiteTelas: ruim });
      assert.equal(r.status, 400, JSON.stringify(ruim));
      assert.match(r.corpo.erro, /telas/i);
    }
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM produtos WHERE nome = 'X'").get().n, 0);
  } finally { s.fechar(); }
});

test('cliente novo: telas até o limite do plano passa; acima é recusado com o limite na mensagem; sem telas e plano sem limite passam', async () => {
  const { s, admin, basico, livre } = await cenario();
  try {
    assert.equal((await cli(admin, basico, 2)).status, 201, 'igual ao limite');
    assert.equal((await cli(admin, basico, 1)).status, 201);
    assert.equal((await cli(admin, basico, undefined)).status, 201, 'sem informar telas');
    assert.equal((await cli(admin, basico, null)).status, 201);
    const r = await cli(admin, basico, 3);
    assert.equal(r.status, 400);
    assert.deepEqual([r.corpo.codigo, r.corpo.limite], ['LIMITE_TELAS', 2]);
    assert.match(r.corpo.erro, /Básico/);
    assert.match(r.corpo.erro, /2 telas/);
    assert.equal((await cli(admin, livre, 99)).status, 201, 'plano sem limite aceita até 99');
    assert.equal((await cli(admin, livre, 100)).status, 400);
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM clientes WHERE telas = 3").get().n, 0, 'o recusado não foi gravado');
  } finally { s.fechar(); }
});

test('editar cliente: telas acima do limite é recusado; trocar para plano de limite menor com telas maiores é recusado; sem mexer em telas/plano nunca bloqueia', async () => {
  const { s, admin, dono, basico, premium } = await cenario();
  try {
    const c = (await cli(admin, premium, 4)).corpo;
    const editar = (corpo) => admin('PUT', `/api/clientes/${c.id}`, { nome: 'Cláudia', produtoId: premium.id, telas: 4, ...corpo });
    assert.equal((await editar({ telas: 5 })).status, 400);
    assert.equal((await editar({ telas: 3 })).status, 200);
    // trocar para o Básico (limite 2) com 3 telas: recusado; com 2: ok
    assert.equal((await editar({ produtoId: basico.id, telas: 3 })).status, 400);
    assert.equal((await editar({ produtoId: basico.id, telas: 2 })).status, 200);
    // limite do plano baixa DEPOIS de o cliente existir: ele fica como está e continua editável nos outros campos
    await admin('PUT', `/api/produtos/${premium.id}`, { nome: 'Premium', valorCentavos: 2990, diasValidade: 30, limiteTelas: 4 });
    const c2 = (await cli(admin, premium, 4)).corpo;
    s.db.prepare('UPDATE produtos SET limite_telas = 3 WHERE id = ?').run(premium.id); // admin baixou o limite
    const nota = await admin('PUT', `/api/clientes/${c2.id}`, { nome: 'Cláudia Nova', produtoId: premium.id, telas: 4, notas: 'só a nota mudou' });
    assert.equal(nota.status, 200, JSON.stringify(nota.corpo));
    assert.equal(s.db.prepare('SELECT telas FROM clientes WHERE id = ?').get(c2.id).telas, 4, 'valor antigo preservado');
    assert.equal((await admin('PUT', `/api/clientes/${c2.id}`, { nome: 'Cláudia Nova', produtoId: premium.id, telas: 5 })).status, 400, 'mexer em telas valida de novo');
    // outra empresa: limite do plano dela não interfere
    const outro = await s.novoUsuario('bia@b.com');
    const planoB = await novoProduto(outro, { nome: 'Básico', limiteTelas: 1 });
    assert.equal((await cli(admin, premium, 3)).status, 201);
    assert.equal((await cli(outro, planoB, 2)).status, 400);
    void dono;
  } finally { s.fechar(); }
});

test('baixar o limite do plano não altera clientes existentes e informa quantos ficaram acima', async () => {
  const { s, admin, premium } = await cenario();
  try {
    await cli(admin, premium, 4);
    await cli(admin, premium, 4, { nome: 'Rita' });
    await cli(admin, premium, 2, { nome: 'Lia' });
    const r = await admin('PUT', `/api/produtos/${premium.id}`, { nome: 'Premium', valorCentavos: 2990, diasValidade: 30, limiteTelas: 3 });
    assert.equal(r.status, 200);
    assert.deepEqual([r.corpo.limiteTelas, r.corpo.clientesAcimaDoLimite], [3, 2]);
    assert.deepEqual(s.db.prepare('SELECT telas FROM clientes ORDER BY id').all().map((x) => x.telas), [4, 4, 2], 'nenhum cliente foi alterado');
    // sem baixar, não há aviso
    assert.equal((await admin('PUT', `/api/produtos/${premium.id}`, { nome: 'Premium', valorCentavos: 2990, diasValidade: 30, limiteTelas: 5 })).corpo.clientesAcimaDoLimite, 0);
  } finally { s.fechar(); }
});

test('importação CSV respeita o limite do plano de cada linha', async () => {
  const { s, admin, basico, livre } = await cenario();
  try {
    const csv = ['nome;whatsapp;plano;telas', 'Ana;(11) 91234-5678;Básico;2', 'Bruno;(11) 91234-5679;Básico;3', 'Carla;(11) 91234-5680;Livre;9', 'Davi;(11) 91234-5681;Básico;'].join('\n');
    const previa = (await admin('POST', '/api/clientes/importar', { csv })).corpo;
    assert.deepEqual([previa.validos, previa.invalidos], [3, 1]);
    const ruim = previa.linhas.find((l) => !l.ok);
    assert.equal(ruim.nome, 'Bruno');
    assert.match(ruim.erro, /Básico/);
    assert.match(ruim.erro, /2 telas/);
    const r = (await admin('POST', '/api/clientes/importar', { csv, confirmar: true })).corpo;
    assert.equal(r.importados, 3);
    assert.deepEqual(s.db.prepare('SELECT nome FROM clientes ORDER BY nome').all().map((x) => x.nome), ['Ana', 'Carla', 'Davi']);
    void basico; void livre;
  } finally { s.fechar(); }
});

test('banco: o gatilho também recusa telas acima do limite (SQL direto) e deixa passar o que não mexe em telas/plano', async () => {
  const { s, dono, basico } = await cenario();
  try {
    const ins = (telas) => s.db.prepare("INSERT INTO clientes (owner_id, nome, produto_id, telas) VALUES (?, 'X', ?, ?)").run(dono, basico.id, telas);
    assert.throws(() => ins(3), /telas/);
    assert.ok(ins(2));
    const id = Number(s.db.prepare('SELECT MAX(id) id FROM clientes').get().id);
    s.db.prepare('UPDATE produtos SET limite_telas = 1 WHERE id = ?').run(basico.id);
    assert.ok(s.db.prepare("UPDATE clientes SET nome = 'Y' WHERE id = ?").run(id), 'não mexe em telas/plano: passa');
    assert.ok(s.db.prepare('UPDATE clientes SET telas = telas WHERE id = ?').run(id), 'mesmo valor: passa');
    assert.throws(() => s.db.prepare('UPDATE clientes SET telas = 3 WHERE id = ?').run(id), /telas/, 'mudar telas para acima do limite: recusado');
    assert.equal(s.db.prepare('SELECT limite_telas FROM produtos WHERE nome = ?').get('Livre').limite_telas, null);
  } finally { s.fechar(); }
});

test('operador não altera o limite do plano (produtos:escrever) e vê o limite ao listar', async () => {
  const { s, admin, basico } = await cenario();
  try {
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    assert.equal((await op('PUT', `/api/produtos/${basico.id}`, { nome: 'Básico', valorCentavos: 2990, diasValidade: 30, limiteTelas: 50 })).status, 403);
    assert.equal((await op('GET', '/api/produtos')).corpo.find((p) => p.nome === 'Básico').limiteTelas, 2);
  } finally { s.fechar(); }
});
