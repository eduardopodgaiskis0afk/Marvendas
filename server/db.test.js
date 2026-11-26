import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { abrirBanco, migrar } from './db.js';

const novoBanco = () => abrirBanco(':memory:');

const criarUsuario = (db, email = 'a@b.com') =>
  Number(db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana Silva', ?, 'x')").run(email).lastInsertRowid);

const criarProduto = (db, owner) =>
  Number(db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos, dias_validade) VALUES (?, 'Plano', 2990, 30)").run(owner).lastInsertRowid);

const criarCliente = (db, owner, produto) =>
  Number(db.prepare("INSERT INTO clientes (owner_id, nome, produto_id, vencimento) VALUES (?, 'Bia Souza', ?, '2026-12-01')").run(owner, produto).lastInsertRowid);

const rejeita = (fn, trecho) => assert.throws(fn, (e) => new RegExp(trecho, 'i').test(e.message));

test('migrações são idempotentes: rodar de novo não aplica nada', () => {
  const db = novoBanco();
  assert.deepEqual(migrar(db), []);
  const n = db.prepare('SELECT count(*) AS n FROM schema_migrations').get().n;
  assert.equal(n, 14);
});

test('cria todas as tabelas esperadas', () => {
  const db = novoBanco();
  const tabelas = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
  for (const t of ['usuarios', 'produtos', 'clientes', 'cobrancas', 'schema_migrations']) {
    assert.ok(tabelas.includes(t), `falta a tabela ${t}`);
  }
});

test('adota banco antigo que já tinha a tabela usuarios (sem schema_migrations)', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, email TEXT NOT NULL UNIQUE, senha_hash TEXT NOT NULL, criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  db.exec("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Velho', 'v@b.com', 'h')");
  migrar(db);
  assert.equal(db.prepare('SELECT count(*) AS n FROM usuarios').get().n, 1);
});

test('foreign keys estão ligadas e journal/timeout configurados', () => {
  const db = novoBanco();
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, 5000);
  const dono = criarUsuario(db);
  rejeita(() => db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos) VALUES (999, 'X', 100)").run(), 'FOREIGN KEY');
  assert.ok(dono);
});

test('produto: valor negativo, nome vazio e validade zero são rejeitados', () => {
  const db = novoBanco();
  const dono = criarUsuario(db);
  const ins = db.prepare('INSERT INTO produtos (owner_id, nome, valor_centavos, dias_validade) VALUES (?, ?, ?, ?)');
  rejeita(() => ins.run(dono, 'X', -1, 30), 'CHECK');
  rejeita(() => ins.run(dono, '   ', 100, 30), 'CHECK');
  rejeita(() => ins.run(dono, 'X', 100, 0), 'CHECK');
  ins.run(dono, 'Sem validade', 100, null); // permitido
});

test('cliente: vencimento só aceita YYYY-MM-DD', () => {
  const db = novoBanco();
  const dono = criarUsuario(db);
  const ins = db.prepare("INSERT INTO clientes (owner_id, nome, vencimento) VALUES (?, 'Bia', ?)");
  rejeita(() => ins.run(dono, '01/12/2026'), 'CHECK');
  ins.run(dono, '2026-12-01');
});

test('não deixa apagar produto/cliente que têm cobrança (RESTRICT)', () => {
  const db = novoBanco();
  const dono = criarUsuario(db);
  const prod = criarProduto(db, dono);
  const cli = criarCliente(db, dono, prod);
  db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, produto_id, valor_centavos, vencimento_ref) VALUES (?, ?, ?, 2990, '2026-12-01')").run(dono, cli, prod);
  rejeita(() => db.prepare('DELETE FROM clientes WHERE id = ?').run(cli), 'FOREIGN KEY');
  rejeita(() => db.prepare('DELETE FROM produtos WHERE id = ?').run(prod), 'FOREIGN KEY');
});

test('cobrança: estado inválido e PAGA sem pago_em são rejeitados', () => {
  const db = novoBanco();
  const dono = criarUsuario(db);
  const cli = criarCliente(db, dono, criarProduto(db, dono));
  const ins = db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, valor_centavos, vencimento_ref, estado, pago_em) VALUES (?, ?, 100, '2026-12-01', ?, ?)");
  rejeita(() => ins.run(dono, cli, 'INVENTADO', null), 'CHECK');
  rejeita(() => ins.run(dono, cli, 'PAGA', null), 'CHECK');
  ins.run(dono, cli, 'PAGA', '2026-12-01 10:00:00');
});

test('cobrança: só uma aberta por cliente+vencimento; paga/cancelada não bloqueia', () => {
  const db = novoBanco();
  const dono = criarUsuario(db);
  const cli = criarCliente(db, dono, criarProduto(db, dono));
  const ins = db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, valor_centavos, vencimento_ref, estado, pago_em) VALUES (?, ?, 100, '2026-12-01', ?, ?)");
  ins.run(dono, cli, 'PENDENTE', null);
  rejeita(() => ins.run(dono, cli, 'PENDENTE', null), 'UNIQUE');
  ins.run(dono, cli, 'CANCELADA', null);
});

test('provider_txid é único (base da idempotência da baixa)', () => {
  const db = novoBanco();
  const dono = criarUsuario(db);
  const cli = criarCliente(db, dono, criarProduto(db, dono));
  const ins = db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, valor_centavos, vencimento_ref, estado, provider_txid) VALUES (?, ?, 100, ?, 'CANCELADA', ?)");
  ins.run(dono, cli, '2026-12-01', 'TX1');
  rejeita(() => ins.run(dono, cli, '2027-01-01', 'TX1'), 'UNIQUE');
});

test('migração com erro faz rollback e não fica registrada', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  fs.writeFileSync(path.join(pasta, '001_ok.sql'), 'CREATE TABLE a (x INTEGER);');
  fs.writeFileSync(path.join(pasta, '002_ruim.sql'), 'CREATE TABLE b (x INTEGER); CREATE TABLE a (x INTEGER);');
  const db = new DatabaseSync(':memory:');
  assert.throws(() => migrar(db, pasta), /002_ruim/);
  const nomes = db.prepare('SELECT nome FROM schema_migrations').all().map((r) => r.nome);
  assert.deepEqual(nomes, ['001_ok.sql']);
  const b = db.prepare("SELECT name FROM sqlite_master WHERE name='b'").get();
  assert.equal(b, undefined);
});
