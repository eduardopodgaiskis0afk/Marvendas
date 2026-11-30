import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { abrirBanco, migrar } from './db.js';
import { PERMISSOES, pode } from './permissoes.js';
import { MAX_OPERADORES } from './routes/equipe.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';

const SENHA_OP = 'senha-operador-1';

// Admin + operador da mesma conta, com produto e cliente já cadastrados.
async function montarConta(s, emailAdmin = 'ana@b.com', emailOp = 'caio@b.com') {
  const admin = await s.novoUsuario(emailAdmin);
  const criado = await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: emailOp, senha: SENHA_OP });
  assert.equal(criado.status, 201);
  const operador = await s.entrar(emailOp, SENHA_OP);
  const produto = await novoProduto(admin);
  const cliente = await criarCliente(admin, produto);
  return { admin, operador, operadorId: criado.corpo.id, produto, cliente };
}

// Foto do estado do banco para provar que uma tentativa negada NÃO alterou nada
const foto = (db, ...tabelas) =>
  JSON.stringify(tabelas.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()));

// ---------- matriz de permissões ----------

test('matriz: operador tem EXATAMENTE leitura (clientes, planos, serviços, contadores) + renovar; admin tem tudo; resto é negado', () => {
  assert.deepEqual([...PERMISSOES.operador].sort(), ['clientes:ler', 'clientes:renovar', 'contratacoes:ler', 'dashboard:ler', 'notificacoes:ler', 'notificacoes:marcar', 'produtos:ler']);
  for (const p of PERMISSOES.admin) assert.equal(pode('admin', p), true, p);
  for (const p of ['produtos:escrever', 'clientes:escrever', 'clientes:excluir', 'clientes:exportar', 'clientes:anonimizar', 'equipe:gerenciar', 'financeiro:ler', 'despesas:ler', 'despesas:escrever', 'contratacoes:escrever', 'cofre:gerenciar']) {
    assert.equal(pode('operador', p), false, p);
  }
});

test('negar por padrão: papel/permissão desconhecidos, ausentes ou "maliciosos" não passam', () => {
  assert.equal(pode('admin', 'permissao:inexistente'), false);
  for (const papel of ['root', 'ADMIN', '', undefined, null, 123, '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.equal(pode(papel, 'produtos:ler'), false, String(papel));
  }
});

// ---------- operador ----------

test('operador vê os dados da conta e consegue RENOVAR (cobrança)', async () => {
  const s = await subir();
  try {
    const { operador, produto, cliente } = await montarConta(s);
    assert.equal((await operador('GET', '/api/produtos')).corpo[0].id, produto.id);
    assert.equal((await operador('GET', '/api/clientes')).corpo[0].id, cliente.id);
    const r = await operador('POST', `/api/clientes/${cliente.id}/renovar`, { vencimentoAtual: cliente.vencimento });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.diasRestantes, 60);
  } finally { s.fechar(); }
});

test('operador é NEGADO (403) em toda ação de escrita/exclusão/equipe e nada muda no banco', async () => {
  const s = await subir();
  try {
    const { operador, produto, cliente, operadorId } = await montarConta(s);
    const antes = foto(s.db, 'produtos', 'clientes', 'usuarios');
    const negadas = [
      ['POST', '/api/produtos', { nome: 'Hack', valorCentavos: 1 }],
      ['PUT', `/api/produtos/${produto.id}`, { nome: 'Hack', valorCentavos: 1 }],
      ['DELETE', `/api/produtos/${produto.id}`],
      ['POST', '/api/clientes', { nome: 'Hack Hack', produtoId: produto.id }],
      ['PUT', `/api/clientes/${cliente.id}`, { nome: 'Hack Hack', produtoId: produto.id }],
      ['DELETE', `/api/clientes/${cliente.id}`],
      ['GET', '/api/equipe'],
      ['POST', '/api/equipe', { nome: 'Outro Op', email: 'x@b.com', senha: 'senha-longa-1' }],
      ['DELETE', `/api/equipe/${operadorId}`],
    ];
    for (const [m, c, corpo] of negadas) {
      const r = await operador(m, c, corpo);
      assert.equal(r.status, 403, `${m} ${c}`);
      assert.equal(r.corpo.erro, 'Você não tem permissão para esta ação.');
    }
    assert.equal(foto(s.db, 'produtos', 'clientes', 'usuarios'), antes);
  } finally { s.fechar(); }
});

test('sem login → 401 (não 403) nas rotas de equipe', async () => {
  const s = await subir();
  try {
    for (const [m, c] of [['GET', '/api/equipe'], ['POST', '/api/equipe'], ['DELETE', '/api/equipe/1']]) {
      const r = await fetch(`${s.base}${c}`, { method: m, headers: { 'Content-Type': 'application/json' }, body: m === 'POST' ? '{}' : undefined });
      assert.equal(r.status, 401, `${m} ${c}`);
    }
  } finally { s.fechar(); }
});

test('/api/me informa o papel e NÃO expõe a conta interna', async () => {
  const s = await subir();
  try {
    const { admin, operador } = await montarConta(s);
    const a = (await admin('GET', '/api/me')).corpo;
    const o = (await operador('GET', '/api/me')).corpo;
    assert.equal(a.papel, 'admin');
    assert.equal(o.papel, 'operador');
    assert.equal(o.contaId, undefined);
    assert.equal(o.senha_hash, undefined);
  } finally { s.fechar(); }
});

// ---------- anti-IDOR entre contas ----------

test('anti-IDOR: nenhuma rota com id deixa a conta A tocar nos dados da conta B (404) — nem o operador de A', async () => {
  const s = await subir();
  try {
    const A = await montarConta(s, 'ana@b.com', 'caio@b.com');
    const B = await montarConta(s, 'bia@b.com', 'davi@b.com');
    const antes = foto(s.db, 'produtos', 'clientes', 'usuarios');

    for (const [nome, quem] of [['admin de A', A.admin], ['operador de A', A.operador]]) {
      const ataques = [
        ['PUT', `/api/produtos/${B.produto.id}`, { nome: 'Hack', valorCentavos: 1 }],
        ['DELETE', `/api/produtos/${B.produto.id}`],
        ['PUT', `/api/clientes/${B.cliente.id}`, { nome: 'Hack Hack', produtoId: A.produto.id }],
        ['DELETE', `/api/clientes/${B.cliente.id}`],
        ['POST', `/api/clientes/${B.cliente.id}/renovar`, { vencimentoAtual: B.cliente.vencimento }],
        ['DELETE', `/api/equipe/${B.operadorId}`],
      ];
      for (const [m, c, corpo] of ataques) {
        const r = await quem(m, c, corpo);
        // admin de A: 404 (recurso de outra conta "não existe"); operador de A: 403 ou 404 — nunca sucesso
        assert.ok([403, 404].includes(r.status), `${nome}: ${m} ${c} → ${r.status}`);
        if (nome === 'admin de A') assert.equal(r.status, 404, `${nome}: ${m} ${c}`);
      }
    }
    assert.equal(foto(s.db, 'produtos', 'clientes', 'usuarios'), antes); // B intacta

    // Listagens isoladas
    assert.deepEqual((await A.admin('GET', '/api/clientes')).corpo.map((c) => c.id), [A.cliente.id]);
    assert.deepEqual((await A.operador('GET', '/api/produtos')).corpo.map((p) => p.id), [A.produto.id]);
    assert.deepEqual((await B.operador('GET', '/api/clientes')).corpo.map((c) => c.id), [B.cliente.id]);
    assert.deepEqual((await A.admin('GET', '/api/equipe')).corpo.map((o) => o.id), [A.operadorId]);
  } finally { s.fechar(); }
});

test('cliente da conta A não pode apontar para produto da conta B (400)', async () => {
  const s = await subir();
  try {
    const A = await montarConta(s, 'ana@b.com', 'caio@b.com');
    const B = await montarConta(s, 'bia@b.com', 'davi@b.com');
    assert.equal((await A.admin('POST', '/api/clientes', { nome: 'Cli Novo', produtoId: B.produto.id })).status, 400);
    assert.equal((await A.admin('PUT', `/api/clientes/${A.cliente.id}`, { nome: 'Bia Souza', produtoId: B.produto.id })).status, 400);
  } finally { s.fechar(); }
});

// ---------- equipe ----------

test('admin cria operador: papel e conta vêm do servidor (corpo é ignorado), senha nunca volta', async () => {
  const s = await subir();
  try {
    const outra = await s.novoUsuario('outra@b.com');
    await outra('GET', '/api/me');
    const idOutraConta = s.db.prepare("SELECT id FROM usuarios WHERE email = 'outra@b.com'").get().id;
    const admin = await s.novoUsuario('ana@b.com');
    const idAna = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;

    const r = await admin('POST', '/api/equipe', {
      nome: 'Caio Operador', email: 'CAIO@b.com', senha: SENHA_OP,
      papel: 'admin', conta_id: idOutraConta, contaId: idOutraConta, // tentativa de mass assignment
    });
    assert.equal(r.status, 201);
    assert.equal(r.corpo.papel, 'operador');
    assert.equal(r.corpo.email, 'caio@b.com');
    assert.equal(JSON.stringify(r.corpo).includes('senha'), false);
    const linha = s.db.prepare("SELECT papel, conta_id, senha_hash FROM usuarios WHERE email = 'caio@b.com'").get();
    assert.equal(linha.papel, 'operador');
    assert.equal(linha.conta_id, idAna);
    assert.notEqual(linha.senha_hash, SENHA_OP);
  } finally { s.fechar(); }
});

test('cadastro público ignora papel/conta enviados: quem se cadastra é admin da PRÓPRIA conta', async () => {
  const s = await subir();
  try {
    await s.novoUsuario('ana@b.com');
    const r = await fetch(`${s.base}/api/cadastro`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: 'Invasor Teste', email: 'inv@b.com', senha: 'senha-longa-1', papel: 'operador', conta_id: 1, contaId: 1 }),
    });
    assert.equal(r.status, 201);
    const u = s.db.prepare("SELECT id, papel, conta_id FROM usuarios WHERE email = 'inv@b.com'").get();
    assert.equal(u.papel, 'admin');
    assert.equal(u.conta_id, u.id); // conta própria, não a da Ana
  } finally { s.fechar(); }
});

test('equipe: validação (400), e-mail em uso (409), limite por conta e listagem sem dados sensíveis', async () => {
  const s = await subir();
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const ok = { nome: 'Caio Operador', email: 'caio@b.com', senha: SENHA_OP };
    assert.equal((await admin('POST', '/api/equipe', { ...ok, senha: 'curta' })).status, 400);
    assert.equal((await admin('POST', '/api/equipe', { ...ok, email: 'invalido' })).status, 400);
    assert.equal((await admin('POST', '/api/equipe', { ...ok, nome: 'Um' })).status, 400);
    assert.equal((await admin('POST', '/api/equipe', ok)).status, 201);
    assert.equal((await admin('POST', '/api/equipe', ok)).status, 409);                       // operador repetido
    assert.equal((await admin('POST', '/api/equipe', { ...ok, email: 'ana@b.com' })).status, 409); // e-mail de admin

    for (let i = 2; i <= MAX_OPERADORES; i++) {
      assert.equal((await admin('POST', '/api/equipe', { ...ok, email: `op${i}@b.com` })).status, 201, `operador ${i}`);
    }
    const alemDoLimite = await admin('POST', '/api/equipe', { ...ok, email: 'extra@b.com' });
    assert.equal(alemDoLimite.status, 400);
    assert.match(alemDoLimite.corpo.erro, /Limite/);

    const lista = (await admin('GET', '/api/equipe')).corpo;
    assert.equal(lista.length, MAX_OPERADORES);
    assert.ok(lista.every((o) => o.papel === 'operador' && !('senha_hash' in o) && !('senha' in o)));
  } finally { s.fechar(); }
});

test('remover operador: perde acesso na hora (cookie antigo → 401) e não consegue logar de novo', async () => {
  const s = await subir();
  try {
    const { admin, operador, operadorId } = await montarConta(s);
    assert.equal((await operador('GET', '/api/clientes')).status, 200);
    assert.equal((await admin('DELETE', `/api/equipe/${operadorId}`)).status, 204);
    assert.equal((await operador('GET', '/api/clientes')).status, 401);
    const volta = await s.entrar('caio@b.com', SENHA_OP);
    assert.equal((await volta('GET', '/api/me')).status, 401);
    assert.equal((await admin('DELETE', `/api/equipe/${operadorId}`)).status, 404); // já removido
    assert.equal((await admin('GET', '/api/clientes')).corpo.length, 1);             // os dados da conta ficam
  } finally { s.fechar(); }
});

test('a rota de equipe nunca remove admin (nem o próprio) e rejeita id inválido', async () => {
  const s = await subir();
  try {
    const A = await montarConta(s, 'ana@b.com', 'caio@b.com');
    const B = await montarConta(s, 'bia@b.com', 'davi@b.com');
    const idAna = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    const idBia = s.db.prepare("SELECT id FROM usuarios WHERE email = 'bia@b.com'").get().id;
    assert.equal((await A.admin('DELETE', `/api/equipe/${idAna}`)).status, 404);
    assert.equal((await A.admin('DELETE', `/api/equipe/${idBia}`)).status, 404);
    for (const id of ['abc', '-1', '1.5', '99999999999999999999', "1;DROP TABLE usuarios"]) {
      assert.equal((await A.admin('DELETE', `/api/equipe/${encodeURIComponent(id)}`)).status, 404, id);
    }
    assert.equal(s.db.prepare('SELECT count(*) n FROM usuarios').get().n, 4);
    assert.ok(B);
  } finally { s.fechar(); }
});

// ---------- integridade no próprio banco ----------

test('banco: admin vira dono da própria conta; operador só dentro de conta de admin', () => {
  const db = abrirBanco(':memory:');
  const ins = db.prepare('INSERT INTO usuarios (nome, email, senha_hash, papel, conta_id) VALUES (?, ?, ?, ?, ?)');
  const admin = Number(ins.run('Ana Silva', 'a@b.com', 'h', 'admin', null).lastInsertRowid);
  assert.equal(db.prepare('SELECT conta_id FROM usuarios WHERE id = ?').get(admin).conta_id, admin);

  const op = Number(ins.run('Caio Op', 'c@b.com', 'h', 'operador', admin).lastInsertRowid);
  assert.throws(() => ins.run('X Y', 'x1@b.com', 'h', 'operador', null), /operador precisa/);           // solto
  assert.throws(() => ins.run('X Y', 'x2@b.com', 'h', 'operador', op), /operador precisa/);              // dentro de operador
  assert.throws(() => ins.run('X Y', 'x3@b.com', 'h', 'operador', 9999), /operador precisa/);             // conta inexistente
  assert.throws(() => ins.run('X Y', 'x4@b.com', 'h', 'admin', admin), /admin cria a propria conta/);     // admin em conta alheia
  assert.throws(() => ins.run('X Y', 'x5@b.com', 'h', 'chefe', null), /CHECK/i);                          // papel inventado
});

test('banco: papel e conta são imutáveis (ninguém se promove nem troca de conta)', () => {
  const db = abrirBanco(':memory:');
  const ins = db.prepare('INSERT INTO usuarios (nome, email, senha_hash, papel, conta_id) VALUES (?, ?, ?, ?, ?)');
  const admin = Number(ins.run('Ana Silva', 'a@b.com', 'h', 'admin', null).lastInsertRowid);
  const outro = Number(ins.run('Bia Silva', 'b@b.com', 'h', 'admin', null).lastInsertRowid);
  const op = Number(ins.run('Caio Op', 'c@b.com', 'h', 'operador', admin).lastInsertRowid);
  assert.throws(() => db.prepare("UPDATE usuarios SET papel = 'admin' WHERE id = ?").run(op), /imutaveis|imutáveis|nao podem/);
  assert.throws(() => db.prepare('UPDATE usuarios SET conta_id = ? WHERE id = ?').run(outro, op), /nao podem/);
  assert.throws(() => db.prepare("UPDATE usuarios SET papel = 'operador' WHERE id = ?").run(admin), /nao podem/);
  db.prepare("UPDATE usuarios SET nome = 'Caio Novo' WHERE id = ?").run(op); // outros campos seguem editáveis
});

test('banco: apagar o admin leva junto operadores, sessões e dados da conta', () => {
  const db = abrirBanco(':memory:');
  const ins = db.prepare('INSERT INTO usuarios (nome, email, senha_hash, papel, conta_id) VALUES (?, ?, ?, ?, ?)');
  const admin = Number(ins.run('Ana Silva', 'a@b.com', 'h', 'admin', null).lastInsertRowid);
  const op = Number(ins.run('Caio Op', 'c@b.com', 'h', 'operador', admin).lastInsertRowid);
  db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos) VALUES (?, 'P', 100)").run(admin);
  db.prepare("INSERT INTO sessoes (id_hash, usuario_id, criada_em, expira_em) VALUES ('h1', ?, 'a', 'b')").run(op);
  db.prepare('DELETE FROM usuarios WHERE id = ?').run(admin);
  for (const t of ['usuarios', 'produtos', 'sessoes']) {
    assert.equal(db.prepare(`SELECT count(*) n FROM ${t}`).get().n, 0, t);
  }
});

test('migração 005 adota usuários antigos como admin da própria conta', () => {
  // Monta um banco "antigo": só as migrações 001–004
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-antiga-'));
  const reais = path.join(import.meta.dirname, 'migrations', 'privado');
  for (const f of fs.readdirSync(reais).filter((n) => /^00[1-4]_/.test(n))) {
    fs.copyFileSync(path.join(reais, f), path.join(pasta, f));
  }
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrar(db, pasta);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana Silva', 'a@b.com', 'h')").run();
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Bia Silva', 'b@b.com', 'h')").run();
  db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos) VALUES (1, 'P', 100)").run();

  assert.deepEqual(migrar(db), ['005_papeis.sql', '006_contato_protegido.sql', '007_senha_resets.sql', '008_ponte.sql', '009_sessao_origem.sql', '010_despesas.sql', '011_cofre.sql', '012_clientes_campos.sql', '013_arquivos.sql', '014_contratacoes.sql', '015_contratacao_ajustes.sql', '016_templates.sql', '017_config_conta.sql', '018_notificacoes.sql', '019_whatsapp.sql', '020_outbox.sql', '021_regua.sql', '022_assinatura.sql', '023_formatos_data.sql', '024_saude_whatsapp.sql', '025_evolution.sql', '026_limite_telas.sql', '027_custos_plano.sql', '028_despesas_vinculo.sql', '029_whatsapp_metodos.sql', '030_meta_webhook_evento.sql', '031_whatsapp_queda.sql', '032_fim_simulacao.sql', '033_whatsapp_sistema.sql', '034_pagina_pagamento.sql', '035_mensagens_agendadas.sql', '036_cobranca_agrupada.sql']); // aplica só as novas, por cima dos dados
  const us = db.prepare('SELECT id, papel, conta_id FROM usuarios ORDER BY id').all().map((u) => ({ ...u }));
  assert.deepEqual(us, [{ id: 1, papel: 'admin', conta_id: 1 }, { id: 2, papel: 'admin', conta_id: 2 }]);
  assert.equal(db.prepare('SELECT count(*) n FROM produtos').get().n, 1); // dados preservados
});
