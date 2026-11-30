import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { DatabaseSync } from 'node:sqlite';
import { migrar } from './db.js';
import { criarCripto } from './lib/cripto.js';
import { criarLogger } from './lib/logger.js';
import { aadConta, anonimizarExcluidosAntigos, hashContato, protegerContatos } from './lib/protecao-dados.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';

const TEL = '+5511912345678';
const cripto = criarCripto({ chave: process.env.CHAVE_MESTRA }); // a mesma chave de .env.test que o app usa

async function conta(s, emailAdmin = 'ana@b.com', emailOp = 'caio@b.com') {
  const admin = await s.novoUsuario(emailAdmin);
  await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: emailOp, senha: 'senha-operador-1' });
  const operador = await s.entrar(emailOp, 'senha-operador-1');
  const produto = await novoProduto(admin);
  return { admin, operador, produto };
}
const linha = (db, id) => db.prepare('SELECT * FROM clientes WHERE id = ?').get(id);

// ---------- contato cifrado em repouso ----------

test('no banco o contato só existe CIFRADO (nem telefone nem e-mail em claro); a API devolve o original', async () => {
  const s = await subir();
  try {
    const { admin, produto } = await conta(s);
    const tel = await criarCliente(admin, produto, { nome: 'Bia Souza', contato: '(11) 91234-5678' });
    const mail = await criarCliente(admin, produto, { nome: 'Caio Lima', contato: 'Caio@Exemplo.com' });
    assert.equal(tel.contato, TEL);
    assert.equal(mail.contato, 'caio@exemplo.com');

    for (const c of [tel, mail]) {
      const l = linha(s.db, c.id);
      assert.match(l.contato, /^v1\.[0-9a-f]{8}\.[A-Za-z0-9_-]+$/);
      assert.match(l.contato_hash, /^[0-9a-f]{64}$/);
      assert.doesNotMatch(JSON.stringify({ ...l }), /91234|5511|caio@|exemplo/i);
    }
    // varredura bruta de TODAS as tabelas: o telefone não aparece em lugar nenhum
    for (const t of ['clientes', 'usuarios', 'produtos', 'sessoes', 'tentativas_login']) {
      const todas = JSON.stringify(s.db.prepare(`SELECT * FROM ${t}`).all());
      assert.doesNotMatch(todas, /91234|5511912345678/, t);
    }
  } finally { s.fechar(); }
});

test('sem contato: coluna e hash ficam NULL; editar troca cifra e hash; limpar zera os dois', async () => {
  const s = await subir();
  try {
    const { admin, produto } = await conta(s);
    const c = await criarCliente(admin, produto);
    assert.deepEqual([linha(s.db, c.id).contato, linha(s.db, c.id).contato_hash], [null, null]);

    const put = (contato) => admin('PUT', `/api/clientes/${c.id}`, { nome: 'Bia Souza', produtoId: produto.id, contato });
    await put(TEL);
    const antes = { ...linha(s.db, c.id) };
    await put(TEL);
    const depois = linha(s.db, c.id);
    assert.notEqual(depois.contato, antes.contato);          // IV novo a cada gravação
    assert.equal(depois.contato_hash, antes.contato_hash);   // hash estável
    await put('+5521987654321');
    assert.notEqual(linha(s.db, c.id).contato_hash, antes.contato_hash);
    const limpo = await put('');
    assert.equal(limpo.corpo.contato, null);
    assert.deepEqual([linha(s.db, c.id).contato, linha(s.db, c.id).contato_hash], [null, null]);
  } finally { s.fechar(); }
});

test('hash de busca: acha clientes pelo telefone sem guardá-lo; é POR CONTA (sem correlação entre contas)', async () => {
  const s = await subir();
  try {
    const A = await conta(s, 'ana@b.com', 'caio@b.com');
    const B = await conta(s, 'bia@b.com', 'davi@b.com');
    const a1 = await criarCliente(A.admin, A.produto, { contato: TEL });
    const a2 = await criarCliente(A.admin, A.produto, { nome: 'Outro Cliente', contato: TEL });
    const b1 = await criarCliente(B.admin, B.produto, { contato: TEL });
    await criarCliente(A.admin, A.produto, { nome: 'Sem Tel Aqui' });

    const idA = s.db.prepare("SELECT conta_id c FROM usuarios WHERE email = 'ana@b.com'").get().c;
    const idB = s.db.prepare("SELECT conta_id c FROM usuarios WHERE email = 'bia@b.com'").get().c;
    const achar = (conta) => s.db.prepare('SELECT id FROM clientes WHERE owner_id = ? AND contato_hash = ? ORDER BY id')
      .all(conta, hashContato(cripto, TEL, conta)).map((r) => r.id);
    assert.deepEqual(achar(idA), [a1.id, a2.id]);
    assert.deepEqual(achar(idB), [b1.id]);
    assert.notEqual(linha(s.db, a1.id).contato_hash, linha(s.db, b1.id).contato_hash); // mesmo telefone, contas diferentes
  } finally { s.fechar(); }
});

test('banco recusa gravar contato em claro (trigger): insert e update; NULL e cifrado passam', async () => {
  const s = await subir();
  try {
    const { admin, produto } = await conta(s);
    const c = await criarCliente(admin, produto, { contato: TEL });
    const owner = linha(s.db, c.id).owner_id;
    assert.throws(() => s.db.prepare("UPDATE clientes SET contato = '+5511912345678' WHERE id = ?").run(c.id), /cifrado/);
    assert.throws(() => s.db.prepare("UPDATE clientes SET contato = 'ana@b.com' WHERE id = ?").run(c.id), /cifrado/);
    assert.throws(() => s.db.prepare("INSERT INTO clientes (owner_id, nome, contato) VALUES (?, 'X Y', '11912345678')").run(owner), /cifrado/);
    s.db.prepare('UPDATE clientes SET contato = NULL WHERE id = ?').run(c.id);
    s.db.prepare('INSERT INTO clientes (owner_id, nome, contato) VALUES (?, ?, ?)').run(owner, 'X Y', cripto.cifrar(TEL, aadConta(owner)));
  } finally { s.fechar(); }
});

// ---------- adulteração ----------

test('linha adulterada ou trocada de conta NÃO derruba a lista: contato vem null + aviso, e o erro vai ao log sem dados', async () => {
  const linhasDeLog = [];
  const logger = criarLogger({ nivel: 'debug', escrever: (l) => linhasDeLog.push(l) });
  const s = await subir(undefined, { logger });
  try {
    const A = await conta(s, 'ana@b.com', 'caio@b.com');
    const B = await conta(s, 'bia@b.com', 'davi@b.com');
    const a1 = await criarCliente(A.admin, A.produto, { nome: 'Cliente Um', contato: TEL });
    const a2 = await criarCliente(A.admin, A.produto, { nome: 'Cliente Dois', contato: '+5521987654321' });
    const b1 = await criarCliente(B.admin, B.produto, { nome: 'Cliente Alheio', contato: '+5531955554444' });

    // atacante com acesso ao arquivo: copia o contato cifrado da conta B para a conta A
    s.db.prepare('UPDATE clientes SET contato = ? WHERE id = ?').run(linha(s.db, b1.id).contato, a1.id);
    // e corrompe outro
    s.db.prepare("UPDATE clientes SET contato = 'v1.deadbeef.AAAA' WHERE id = ?").run(a2.id);

    const r = await A.admin('GET', '/api/clientes');
    assert.equal(r.status, 200);
    for (const c of r.corpo) {
      assert.equal(c.contato, null);
      assert.equal(c.contatoIndisponivel, true);
      assert.ok(c.nome && c.vencimento); // o resto do cliente segue funcionando
    }
    assert.ok(linhasDeLog.some((l) => l.includes('contato_indisponivel')));
    assert.doesNotMatch(linhasDeLog.join('\n'), /5531955554444|5521987654321|91234/);
  } finally { s.fechar(); }
});

// ---------- migração de dados antigos e rotação de chave ----------

function bancoAntigo() {
  // Banco "de antes da T10": migrações 001–005 e contatos em claro
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-t10-'));
  const reais = path.join(import.meta.dirname, 'migrations', 'privado');
  for (const f of fs.readdirSync(reais).filter((n) => /^00[1-5]_/.test(n))) fs.copyFileSync(path.join(reais, f), path.join(pasta, f));
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrar(db, pasta);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana Silva', 'ana@b.com', ?)").run(bcrypt.hashSync('senha-longa-1', 4));
  db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos, dias_validade) VALUES (1, 'Plano', 2990, 30)").run();
  const ins = db.prepare("INSERT INTO clientes (owner_id, nome, contato, produto_id, vencimento) VALUES (1, ?, ?, 1, '2026-12-20')");
  ins.run('Cliente Tel', TEL);
  ins.run('Cliente Mail', 'bia@x.com');
  ins.run('Cliente Nada', null);
  return db;
}

test('migração: contatos antigos em claro são cifrados na inicialização, sem perder nada, e é idempotente', async () => {
  const db = bancoAntigo();
  assert.deepEqual(migrar(db), ['006_contato_protegido.sql', '007_senha_resets.sql', '008_ponte.sql', '009_sessao_origem.sql', '010_despesas.sql', '011_cofre.sql', '012_clientes_campos.sql', '013_arquivos.sql', '014_contratacoes.sql', '015_contratacao_ajustes.sql', '016_templates.sql', '017_config_conta.sql', '018_notificacoes.sql', '019_whatsapp.sql', '020_outbox.sql', '021_regua.sql', '022_assinatura.sql', '023_formatos_data.sql', '024_saude_whatsapp.sql', '025_evolution.sql', '026_limite_telas.sql', '027_custos_plano.sql', '028_despesas_vinculo.sql', '029_whatsapp_metodos.sql', '030_meta_webhook_evento.sql', '031_whatsapp_queda.sql', '032_fim_simulacao.sql', '033_whatsapp_sistema.sql', '034_pagina_pagamento.sql', '035_mensagens_agendadas.sql', '036_cobranca_agrupada.sql']);
  // Antes de proteger, o banco recusa mexer em linhas ainda em claro (falha fechada, nunca em silêncio)
  assert.throws(() => db.prepare("UPDATE clientes SET nome = 'Novo Nome' WHERE id = 1").run(), /cifrado/);

  assert.deepEqual(protegerContatos(db, cripto), { cifrados: 2, recifrados: 0 });
  const todas = db.prepare('SELECT * FROM clientes ORDER BY id').all();
  assert.match(todas[0].contato, /^v1\./);
  assert.match(todas[1].contato, /^v1\./);
  assert.equal(todas[2].contato, null);
  assert.doesNotMatch(JSON.stringify(todas.map((l) => ({ ...l }))), /91234|5511912345678|bia@x/);
  assert.deepEqual(protegerContatos(db, cripto), { cifrados: 0, recifrados: 0 }); // 2ª vez não faz nada

  const s = await subir(undefined, { db });
  try {
    const ana = await s.entrar('ana@b.com', 'senha-longa-1');
    const lista = (await ana('GET', '/api/clientes')).corpo;
    assert.deepEqual(lista.map((c) => c.contato).sort(), [null, 'bia@x.com', TEL].sort());
  } finally { s.fechar(); }
});

test('rotação de chave: recifra com a nova (e gira o hash); sem a antiga o dado não abre; depois não há mais o que recifrar', async () => {
  const chaveA = crypto.randomBytes(32).toString('base64');
  const chaveB = crypto.randomBytes(32).toString('base64');
  const db = bancoAntigo();
  migrar(db);
  protegerContatos(db, criarCripto({ chave: chaveA }));
  const cifradoA = db.prepare('SELECT contato FROM clientes WHERE id = 1').get().contato;
  const hashAntes = db.prepare('SELECT contato_hash h FROM clientes WHERE id = 1').get().h;
  assert.throws(() => criarCripto({ chave: chaveB }).decifrar(cifradoA, aadConta(1)), /inválido/); // sem a antiga não lê

  const rotacionada = criarCripto({ chave: chaveB, chaveAnterior: chaveA });
  assert.deepEqual(protegerContatos(db, rotacionada), { cifrados: 0, recifrados: 2 });
  assert.notEqual(db.prepare('SELECT contato_hash h FROM clientes WHERE id = 1').get().h, hashAntes);

  const soNova = criarCripto({ chave: chaveB }); // a antiga já pode ser descartada
  assert.equal(soNova.decifrar(db.prepare('SELECT contato FROM clientes WHERE id = 1').get().contato, aadConta(1)), TEL);
  assert.deepEqual(protegerContatos(db, soNova), { cifrados: 0, recifrados: 0 });

  const s = await subir(undefined, { db, cripto: soNova }); // e a API segue devolvendo os contatos
  try {
    const ana = await s.entrar('ana@b.com', 'senha-longa-1');
    assert.deepEqual((await ana('GET', '/api/clientes')).corpo.map((c) => c.contato).sort(), [null, 'bia@x.com', TEL].sort());
  } finally { s.fechar(); }
});

// ---------- LGPD: exportação ----------

test('exportar: admin recebe TODOS os dados do titular (contato decifrado, cobranças) como anexo JSON, sem campos internos', async () => {
  const s = await subir(() => new Date('2026-11-20T15:00:00Z'));
  try {
    const { admin, produto } = await conta(s);
    const c = await criarCliente(admin, produto, { nome: 'Bia Souza', contato: TEL });
    const owner = linha(s.db, c.id).owner_id;
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, produto_id, valor_centavos, vencimento_ref, estado, pago_em) VALUES (?, ?, ?, 2990, '2026-11-01', 'PAGA', '2026-11-02 10:00:00')").run(owner, c.id, produto.id);

    const resp = await fetch(`${s.base}/api/clientes/${c.id}/exportar`, { headers: { Cookie: await cookieDe(s, 'ana@b.com') } });
    assert.equal(resp.status, 200);
    assert.match(resp.headers.get('content-disposition'), /attachment; filename="cliente-\d+\.json"/);
    const j = await resp.json();
    assert.equal(j.geradoEm, '2026-11-20T15:00:00.000Z');
    assert.equal(j.titular.nome, 'Bia Souza');
    assert.equal(j.titular.contato, TEL);
    assert.equal(j.titular.optOutWhatsapp, false);
    assert.equal(j.plano.produto, 'Plano');
    assert.equal(j.cobrancas.length, 1);
    assert.deepEqual([j.cobrancas[0].valorCentavos, j.cobrancas[0].estado], [2990, 'PAGA']);
    assert.doesNotMatch(JSON.stringify(j), /contato_hash|owner|senha|v1\./); // nada interno nem cifrado
  } finally { s.fechar(); }
});

// o helper de teste não expõe o cookie; faz um login rápido só para pegar o Set-Cookie
async function cookieDe(s, email, senha = '12345678') {
  const r = await fetch(`${s.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha }) });
  return r.headers.get('set-cookie').split(';')[0];
}

test('exportar: operador 403, sem login 401, outra conta 404, id inválido 404; cliente "removido" ainda exporta', async () => {
  const s = await subir();
  try {
    const A = await conta(s, 'ana@b.com', 'caio@b.com');
    const B = await conta(s, 'bia@b.com', 'davi@b.com');
    const c = await criarCliente(A.admin, A.produto, { contato: TEL });

    assert.equal((await A.operador('GET', `/api/clientes/${c.id}/exportar`)).status, 403);
    assert.equal((await fetch(`${s.base}/api/clientes/${c.id}/exportar`)).status, 401);
    assert.equal((await B.admin('GET', `/api/clientes/${c.id}/exportar`)).status, 404);
    for (const id of ['abc', '-1', '99999999999999999999']) {
      assert.equal((await A.admin('GET', `/api/clientes/${id}/exportar`)).status, 404, id);
    }
    await A.admin('DELETE', `/api/clientes/${c.id}`); // soft delete: dados ainda existem
    const depois = await A.admin('GET', `/api/clientes/${c.id}/exportar`);
    assert.equal(depois.status, 200);
    assert.ok(depois.corpo.titular.removidoEm);
    assert.equal(depois.corpo.titular.contato, TEL);
  } finally { s.fechar(); }
});

// ---------- LGPD: anonimização ----------

test('anonimizar: apaga nome/contato/hash/consentimento, tira da lista e do export; cobranças ficam; idempotente', async () => {
  const s = await subir();
  try {
    const { admin, produto } = await conta(s);
    const c = await criarCliente(admin, produto, { nome: 'Bia Souza', contato: TEL });
    const owner = linha(s.db, c.id).owner_id;
    s.db.prepare("UPDATE clientes SET consentimento_whatsapp_em = '2026-11-01 10:00:00' WHERE id = ?").run(c.id);
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, valor_centavos, vencimento_ref) VALUES (?, ?, 2990, '2026-12-01')").run(owner, c.id);

    assert.equal((await admin('POST', `/api/clientes/${c.id}/anonimizar`)).status, 204);
    const l = linha(s.db, c.id);
    assert.equal(l.nome, 'Cliente anonimizado');
    assert.deepEqual([l.contato, l.contato_hash, l.consentimento_whatsapp_em], [null, null, null]);
    assert.ok(l.anonimizado_em);
    assert.ok(l.excluido_em);
    assert.deepEqual((await admin('GET', '/api/clientes')).corpo, []);
    assert.equal((await admin('GET', `/api/clientes/${c.id}/exportar`)).status, 404);
    assert.equal((await admin('PUT', `/api/clientes/${c.id}`, { nome: 'Volta Aqui', produtoId: produto.id })).status, 404);
    assert.equal(s.db.prepare('SELECT count(*) n FROM cobrancas WHERE cliente_id = ?').get(c.id).n, 1); // financeiro preservado
    assert.doesNotMatch(JSON.stringify({ ...l }), /Bia|91234|5511/);

    const primeira = l.anonimizado_em;
    assert.equal((await admin('POST', `/api/clientes/${c.id}/anonimizar`)).status, 204); // idempotente
    assert.equal(linha(s.db, c.id).anonimizado_em, primeira);
  } finally { s.fechar(); }
});

test('anonimizar: operador 403; outra conta 404 sem tocar nos dados; sem login 401; funciona em cliente já "removido"', async () => {
  const s = await subir();
  try {
    const A = await conta(s, 'ana@b.com', 'caio@b.com');
    const B = await conta(s, 'bia@b.com', 'davi@b.com');
    const c = await criarCliente(A.admin, A.produto, { nome: 'Bia Souza', contato: TEL });
    const antes = { ...linha(s.db, c.id) };

    assert.equal((await A.operador('POST', `/api/clientes/${c.id}/anonimizar`)).status, 403);
    assert.equal((await B.admin('POST', `/api/clientes/${c.id}/anonimizar`)).status, 404);
    assert.equal((await fetch(`${s.base}/api/clientes/${c.id}/anonimizar`, { method: 'POST' })).status, 401);
    assert.deepEqual({ ...linha(s.db, c.id) }, antes);

    await A.admin('DELETE', `/api/clientes/${c.id}`);
    assert.equal((await A.admin('POST', `/api/clientes/${c.id}/anonimizar`)).status, 204);
    assert.equal(linha(s.db, c.id).nome, 'Cliente anonimizado');
    for (const id of ['abc', '-1', '999999']) assert.equal((await A.admin('POST', `/api/clientes/${id}/anonimizar`)).status, 404, id);
  } finally { s.fechar(); }
});

// ---------- retenção ----------

test('retenção: só quem foi excluído há mais que o prazo é anonimizado; ativos e recentes ficam; é idempotente', async () => {
  const agora = new Date('2026-11-20T12:00:00Z');
  const s = await subir(() => agora);
  try {
    const { admin, produto } = await conta(s);
    const mk = async (nome) => criarCliente(admin, produto, { nome, contato: TEL });
    const antigo = await mk('Excluido Antigo');
    const recente = await mk('Excluido Recente');
    const ativo = await mk('Cliente Ativo');
    const jaAnon = await mk('Ja Anonimizado');
    const set = (id, quando) => s.db.prepare('UPDATE clientes SET excluido_em = ? WHERE id = ?').run(quando, id);
    set(antigo.id, '2026-10-19 12:00:00');   // 32 dias atrás
    set(recente.id, '2026-11-10 12:00:00');  // 10 dias atrás
    await admin('POST', `/api/clientes/${jaAnon.id}/anonimizar`);
    const anonAntes = linha(s.db, jaAnon.id).anonimizado_em;

    assert.equal(anonimizarExcluidosAntigos(s.db, { dias: 30, agora }), 1);
    assert.equal(linha(s.db, antigo.id).nome, 'Cliente anonimizado');
    assert.equal(linha(s.db, antigo.id).contato, null);
    assert.ok(linha(s.db, antigo.id).anonimizado_em);
    assert.equal(linha(s.db, recente.id).nome, 'Excluido Recente'); // ainda dentro do prazo
    assert.ok(linha(s.db, recente.id).contato);
    assert.equal(linha(s.db, ativo.id).nome, 'Cliente Ativo');       // ativo nunca é tocado
    assert.equal(linha(s.db, jaAnon.id).anonimizado_em, anonAntes);

    assert.equal(anonimizarExcluidosAntigos(s.db, { dias: 30, agora }), 0);
    const depois = new Date('2026-12-11T12:00:00Z'); // 31 dias depois de 10/11: agora o "recente" passa do prazo
    assert.equal(anonimizarExcluidosAntigos(s.db, { dias: 30, agora: depois }), 1);
    assert.equal(linha(s.db, recente.id).contato, null);
    assert.equal(linha(s.db, ativo.id).nome, 'Cliente Ativo');
  } finally { s.fechar(); }
});

// ---------- logs sem dados pessoais ----------

test('logs: com tráfego real cheio de dados pessoais, NADA em claro chega ao log (e os eventos úteis existem)', async () => {
  const linhasDeLog = [];
  const logger = criarLogger({ nivel: 'debug', escrever: (l) => linhasDeLog.push(l) });
  const s = await subir(undefined, { logger });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const produto = await novoProduto(admin);
    const c = await criarCliente(admin, produto, { nome: 'Bia Souza', contato: TEL });
    await admin('GET', `/api/clientes?contato=${encodeURIComponent(TEL)}&email=ana@b.com`);   // PII na query string
    await admin('GET', `/api/clientes/${c.id}/exportar`);
    await admin('POST', `/api/clientes/${c.id}/anonimizar`);
    await fetch(`${s.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":"ana@b.com","senha":"senha-correta-1"' }); // JSON quebrado com PII
    for (let i = 0; i < 6; i++) { // dispara o bloqueio da conta (evento com e-mail)
      await fetch(`${s.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ana@b.com', senha: `errada-${i}-xxxxx` }) });
    }
    s.db.close(); // força um erro interno logado
    await fetch(`${s.base}/api/clientes`, { headers: { Cookie: 'sid=qualquer' } });

    const tudo = linhasDeLog.join('\n');
    assert.ok(linhasDeLog.length > 10);
    for (const proibido of ['ana@b.com', '91234', '5511912345678', 'Bia', 'Souza', 'senha-correta-1', 'errada-', '12345678']) {
      assert.ok(!tudo.includes(proibido), `vazou no log: ${proibido}`);
    }
    assert.doesNotMatch(tudo, /[A-Za-z0-9_-]{32,}/); // nenhum token/cookie/hash longo
    assert.doesNotMatch(tudo, /contato=|\?email/); // query string nunca é logada

    const eventos = linhasDeLog.map((l) => JSON.parse(l));
    assert.ok(eventos.some((e) => e.msg === 'requisicao' && e.rota === '/api/clientes/:id/exportar' && e.status === 200));
    assert.ok(eventos.some((e) => e.msg === 'lgpd_exportacao' && e.clienteId === c.id));
    assert.ok(eventos.some((e) => e.msg === 'lgpd_anonimizacao'));
    assert.ok(eventos.some((e) => e.msg === 'conta_bloqueada' && e.email === 'a***@b***.com'));
    assert.ok(eventos.some((e) => e.msg === 'erro_interno'));
  } finally { s.fechar(); }
});
