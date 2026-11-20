import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { abrirBanco } from './db.js';
import { MIGRACOES } from './bancos.js';
import { criarJobs } from './jobs/index.js';
import { criarLogger } from './lib/logger.js';
import { garantirConta, publicarServico, publicarUso, reconciliar, sincronizarContas } from './lib/plataforma.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';

const novaPlataforma = () => abrirBanco(':memory:', MIGRACOES.plataforma);
const linha = (db, sql, ...p) => { const r = db.prepare(sql).get(...p); return r && { ...r }; };

// ---------- esquema: só números e booleanos ----------

test('uso_conta e status_servicos: SÓ inteiros; a única coluna de texto é a data, travada por CHECK (nada de texto livre)', () => {
  const p = novaPlataforma();
  for (const tabela of ['uso_conta', 'status_servicos']) {
    const colunas = p.prepare(`PRAGMA table_info(${tabela})`).all();
    const texto = colunas.filter((c) => c.type !== 'INTEGER').map((c) => `${c.name}:${c.type}`);
    assert.deepEqual(texto, ['atualizado_em:TEXT'], tabela);
  }
  const ok = '2026-11-20T12:00:00.000Z';
  assert.throws(() => p.prepare('INSERT INTO uso_conta (conta_id, clientes_em_uso, atualizado_em) VALUES (1, 1, ?)').run('Bia Souza +5511912345678'), /CHECK/i);
  assert.throws(() => p.prepare('INSERT INTO uso_conta (conta_id, clientes_em_uso, atualizado_em) VALUES (1, -1, ?)').run(ok), /CHECK/i);
  assert.throws(() => p.prepare('INSERT INTO status_servicos (conta_id, whatsapp_conectado, atualizado_em) VALUES (1, 2, ?)').run(ok), /CHECK/i);
  assert.throws(() => p.prepare("INSERT INTO status_servicos (conta_id, pagamento_configurado, atualizado_em) VALUES (1, 'sim', ?)").run(ok), /CHECK/i);
  p.prepare('INSERT INTO uso_conta (conta_id, clientes_em_uso, limite, atualizado_em) VALUES (1, 5, 10, ?)').run(ok);
});

test('contas: status só aceita os 4 valores e origem só os conhecidos', () => {
  const p = novaPlataforma();
  // TEMPORARIO exige data de fim (e só ele a tem): regra imposta por trigger (migração 002)
  const ins = (status, origem) => p.prepare('INSERT INTO contas (nome, status, origem, criada_em, temporario_ate) VALUES (?, ?, ?, ?, ?)')
    .run('Ana Silva', status, origem, '2026-11-20T12:00:00.000Z', status === 'TEMPORARIO' ? '2026-12-20T12:00:00.000Z' : null);
  for (const s of ['ATIVO', 'PENDENTE', 'TEMPORARIO', 'DESATIVADO']) ins(s, 'site');
  assert.throws(() => ins('SUSPENSO', 'site'), /CHECK/i);
  assert.throws(() => ins('ATIVO', 'invasao'), /CHECK/i);
});

// ---------- criação de conta e publicação de uso pelo app ----------

test('cadastro cria a conta na plataforma com o MESMO id do admin; operador não vira conta', async () => {
  const s = await subir();
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const id = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    assert.deepEqual(linha(s.plataforma, 'SELECT id, nome, status, origem FROM contas'), { id, nome: 'Ana Silva', status: 'ATIVO', origem: 'cadastro' });
    assert.deepEqual(linha(s.plataforma, 'SELECT clientes_em_uso, limite FROM uso_conta WHERE conta_id = ?', id), { clientes_em_uso: 0, limite: null });
    assert.deepEqual(linha(s.plataforma, 'SELECT whatsapp_conectado, pagamento_configurado FROM status_servicos WHERE conta_id = ?', id), { whatsapp_conectado: 0, pagamento_configurado: 0 });

    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM contas').get().n, 1);
  } finally { s.fechar(); }
});

test('"clientes em uso" é publicado ao criar, excluir e anonimizar (só o número)', async () => {
  const s = await subir();
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const id = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    const uso = () => s.plataforma.prepare('SELECT clientes_em_uso n FROM uso_conta WHERE conta_id = ?').get(id).n;
    const produto = await novoProduto(admin);

    const c1 = await criarCliente(admin, produto, { nome: 'Bia Souza' });
    assert.equal(uso(), 1);
    const c2 = await criarCliente(admin, produto, { nome: 'Caio Lima' });
    assert.equal(uso(), 2);
    await admin('DELETE', `/api/clientes/${c1.id}`);
    assert.equal(uso(), 1);
    await admin('POST', `/api/clientes/${c2.id}/anonimizar`);
    assert.equal(uso(), 0);
  } finally { s.fechar(); }
});

test('contas diferentes têm contadores independentes', async () => {
  const s = await subir();
  try {
    const ana = await s.novoUsuario('ana@b.com');
    const bia = await s.novoUsuario('bia@b.com');
    const pa = await novoProduto(ana);
    const pb = await novoProduto(bia);
    await criarCliente(ana, pa); await criarCliente(ana, pa); await criarCliente(ana, pa);
    await criarCliente(bia, pb);
    const usos = s.plataforma.prepare('SELECT conta_id, clientes_em_uso n FROM uso_conta ORDER BY conta_id').all().map((r) => r.n);
    assert.deepEqual(usos, [3, 1]);
  } finally { s.fechar(); }
});

test('falha ao publicar NUNCA derruba a requisição do comprador (vai ao log, sem dado) e a reconciliação conserta', async () => {
  const linhas = [];
  const logger = criarLogger({ nivel: 'debug', escrever: (l) => linhas.push(l) });
  const s = await subir(undefined, { logger });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const id = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    const produto = await novoProduto(admin);

    s.plataforma.exec('DROP TABLE uso_conta'); // simula a plataforma indisponível/corrompida
    const r = await admin('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: produto.id, contato: '(11) 91234-5678' });
    assert.equal(r.status, 201); // o comprador não percebe
    assert.ok(linhas.some((l) => l.includes('publicar_uso_falhou')));
    assert.doesNotMatch(linhas.join('\n'), /Bia|Souza|91234/);

    const ddl = fs.readFileSync(path.join(MIGRACOES.plataforma, '001_contas_e_metricas.sql'), 'utf8').match(/CREATE TABLE uso_conta \([\s\S]*?\n\);/)[0];
    s.plataforma.exec(ddl);
    const rel = reconciliar(s.plataforma, s.db);
    assert.equal(rel.usosCorrigidos, 1);
    assert.equal(s.plataforma.prepare('SELECT clientes_em_uso n FROM uso_conta WHERE conta_id = ?').get(id).n, 1);
  } finally { s.fechar(); }
});

// ---------- sincronização e reconciliação ----------

function privadoComAdmins() {
  const db = abrirBanco(':memory:');
  const ins = db.prepare('INSERT INTO usuarios (nome, email, senha_hash, papel, conta_id) VALUES (?, ?, ?, ?, ?)');
  const a = Number(ins.run('Ana Silva', 'a@b.com', 'h', 'admin', null).lastInsertRowid);
  const b = Number(ins.run('Bia Silva', 'b@b.com', 'h', 'admin', null).lastInsertRowid);
  ins.run('Caio Operador', 'c@b.com', 'h', 'operador', a);
  return { db, a, b };
}

test('sincronizarContas: cria uma conta por ADMIN (ids preservados), ignora operadores e é idempotente', () => {
  const { db, a, b } = privadoComAdmins();
  const p = novaPlataforma();
  assert.equal(sincronizarContas(p, db, new Date('2026-11-20T12:00:00Z')), 2);
  assert.deepEqual(p.prepare('SELECT id, nome, origem FROM contas ORDER BY id').all().map((c) => ({ ...c })), [
    { id: a, nome: 'Ana Silva', origem: 'legado' }, { id: b, nome: 'Bia Silva', origem: 'legado' },
  ]);
  assert.equal(p.prepare('SELECT count(*) n FROM uso_conta').get().n, 2);
  assert.equal(sincronizarContas(p, db), 0); // 2ª vez não cria nada
  garantirConta(p, { id: a, nome: 'Outro Nome' }); // e garantirConta não sobrescreve
  assert.equal(linha(p, 'SELECT nome FROM contas WHERE id = ?', a).nome, 'Ana Silva');
});

test('reconciliar: corrige contador divergente, cria conta faltante e REPORTA órfã sem apagá-la', () => {
  const { db, a } = privadoComAdmins();
  const p = novaPlataforma();
  sincronizarContas(p, db);
  db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos) VALUES (?, 'P', 100)").run(a);
  db.prepare("INSERT INTO clientes (owner_id, nome, produto_id) VALUES (?, 'Cliente Um', 1)").run(a);
  db.prepare("INSERT INTO clientes (owner_id, nome, produto_id) VALUES (?, 'Cliente Dois', 1)").run(a);
  db.prepare("INSERT INTO clientes (owner_id, nome, produto_id, excluido_em) VALUES (?, 'Cliente Tres', 1, '2026-01-01 00:00:00')").run(a);
  p.prepare('UPDATE uso_conta SET clientes_em_uso = 42 WHERE conta_id = ?').run(a); // divergência
  p.prepare("INSERT INTO contas (id, nome, criada_em) VALUES (999, 'Sem Admin', '2026-11-20T12:00:00.000Z')").run(); // órfã
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Dora Nova', 'd@b.com', 'h')").run(); // admin sem conta

  const r = reconciliar(p, db);
  assert.equal(r.contasCriadas, 1);
  assert.equal(r.usosCorrigidos, 1); // só a divergente (42→2); a conta recém-criada nasce com 0 e continua 0
  assert.deepEqual(r.contasSemAdmin, [999]);
  assert.equal(linha(p, 'SELECT clientes_em_uso n FROM uso_conta WHERE conta_id = ?', a).n, 2); // exclui o excluído
  assert.ok(linha(p, 'SELECT id FROM contas WHERE id = 999')); // órfã continua lá, para um humano decidir
});

test('publicarServico: só 0/1, só serviços conhecidos', () => {
  const p = novaPlataforma();
  garantirConta(p, { id: 1, nome: 'Ana Silva' });
  publicarServico(p, 1, 'whatsapp_conectado', true);
  publicarServico(p, 1, 'pagamento_configurado', 'qualquer coisa verdadeira');
  assert.deepEqual(linha(p, 'SELECT whatsapp_conectado w, pagamento_configurado c FROM status_servicos'), { w: 1, c: 1 });
  publicarServico(p, 1, 'whatsapp_conectado', 0);
  assert.equal(linha(p, 'SELECT whatsapp_conectado w FROM status_servicos').w, 0);
  assert.throws(() => publicarServico(p, 1, 'token_secreto', 1), /desconhecido/);
  assert.throws(() => publicarServico(p, 1, 'whatsapp_conectado = 1; DROP TABLE contas; --', 1), /desconhecido/);
});

// ---------- privacidade: nada de comprador atravessa a ponte ----------

test('PRIVACIDADE: depois de criar clientes com nome e WhatsApp, o plataforma.db só tem o nome do próprio comprador e números', async () => {
  const s = await subir();
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const produto = await novoProduto(admin, { nome: 'Plano Academia Premium' });
    await criarCliente(admin, produto, { nome: 'Bia Souza', contato: '(11) 91234-5678' });
    await criarCliente(admin, produto, { nome: 'Caio Lima', contato: 'caio.lima@exemplo.com' });
    s.db.prepare('UPDATE clientes SET vencimento = ?').run('2026-12-24');

    const tudo = JSON.stringify(['contas', 'uso_conta', 'status_servicos'].map((t) => s.plataforma.prepare(`SELECT * FROM ${t}`).all()));
    for (const proibido of ['Bia', 'Souza', 'Caio', 'Lima', '91234', '5511', 'exemplo.com', 'Academia', 'Premium', '2026-12-24', 'ana@b.com', '12345678']) {
      assert.ok(!tudo.includes(proibido), `vazou para a plataforma: ${proibido}`);
    }
    assert.ok(tudo.includes('Ana Silva')); // o nome do COMPRADOR (assinante) é dado de plataforma
    // e o arquivo todo (bytes) idem: usa um banco em disco para varrer o conteúdo cru
  } finally { s.fechar(); }
});

// ---------- jobs do worker ----------

test('jobs: retenção anonimiza só quem passou do prazo; reconciliação roda; os logs só têm números', async () => {
  const linhas = [];
  const logger = criarLogger({ nivel: 'debug', escrever: (l) => linhas.push(l) });
  const agora = new Date('2026-11-20T12:00:00Z');
  const s = await subir(() => agora);
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const produto = await novoProduto(admin);
    const antigo = await criarCliente(admin, produto, { nome: 'Bia Souza', contato: '(11) 91234-5678' });
    const recente = await criarCliente(admin, produto, { nome: 'Caio Lima' });
    s.db.prepare("UPDATE clientes SET excluido_em = '2026-10-01 12:00:00' WHERE id = ?").run(antigo.id);
    s.db.prepare("UPDATE clientes SET excluido_em = '2026-11-15 12:00:00' WHERE id = ?").run(recente.id);

    const jobs = criarJobs({ privado: s.db, plataforma: s.plataforma, logger, relogio: () => agora, retencaoDias: 30 });
    assert.equal(jobs.retencaoAgora(), 1);
    assert.equal(s.db.prepare('SELECT nome FROM clientes WHERE id = ?').get(antigo.id).nome, 'Cliente anonimizado');
    assert.equal(s.db.prepare('SELECT nome FROM clientes WHERE id = ?').get(recente.id).nome, 'Caio Lima');
    assert.equal(jobs.retencaoAgora(), 0); // idempotente

    const rel = jobs.reconciliarAgora();
    assert.equal(rel.contasSemAdmin.length, 0);

    jobs.iniciar(); jobs.parar(); // timers não seguram o processo e param limpo
    for (const l of linhas) {
      const o = JSON.parse(l);
      for (const [k, v] of Object.entries(o)) {
        if (['t', 'nivel', 'msg'].includes(k)) continue;
        assert.ok(typeof v === 'number', `log com valor não numérico: ${k}=${v}`);
      }
    }
    assert.doesNotMatch(linhas.join('\n'), /Bia|Souza|91234/);
  } finally { s.fechar(); }
});

test('publicarUso lê a FONTE DA VERDADE (privado) e preserva o limite', () => {
  const { db, a } = privadoComAdmins();
  const p = novaPlataforma();
  sincronizarContas(p, db);
  p.prepare('UPDATE uso_conta SET limite = 10 WHERE conta_id = ?').run(a);
  db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos) VALUES (?, 'P', 100)").run(a);
  db.prepare("INSERT INTO clientes (owner_id, nome, produto_id) VALUES (?, 'Cliente Um', 1)").run(a);
  assert.equal(publicarUso(p, db, a), 1);
  assert.deepEqual(linha(p, 'SELECT clientes_em_uso n, limite FROM uso_conta WHERE conta_id = ?', a), { n: 1, limite: 10 });
});
