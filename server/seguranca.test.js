import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { abrirBanco } from './db.js';
import { criarApp } from './app.js';
import { duracaoBloqueioMin } from './seguranca.js';

const ORIGEM = 'http://localhost:5173';
const J = { 'Content-Type': 'application/json' };

// Sobe um app com banco em memória (ou um banco existente, para simular "reinício").
async function criar(opcoes = {}) {
  const db = opcoes.db ?? abrirBanco(':memory:');
  const { app } = criarApp({ db, origens: [ORIGEM], cadastro: { aberto: true }, registrarErro: () => {}, ...opcoes });
  const servidor = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const req = async (metodo, caminho, corpo, cab = {}) => {
    const r = await fetch(base + caminho, {
      method: metodo, headers: { ...J, ...cab },
      body: corpo === undefined ? undefined : (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)),
    });
    const texto = await r.text();
    let json = null; try { json = texto ? JSON.parse(texto) : null; } catch { /* não é JSON */ }
    return { status: r.status, json, texto, cab: r.headers };
  };
  const fechar = () => { servidor.closeAllConnections?.(); servidor.close(); };
  return { db, req, fechar, base };
}
const comServidor = (opcoes, corpoDoTeste) => async () => {
  const s = await criar(opcoes);
  try { await corpoDoTeste(s); } finally { s.fechar(); }
};

const cadastrar = (s, email = 'ana@b.com', senha = 'senha-correta-1') =>
  s.req('POST', '/api/cadastro', { nome: 'Ana Silva', email, senha });
const logar = (s, email = 'ana@b.com', senha = 'senha-correta-1') =>
  s.req('POST', '/api/login', { email, senha });

// ---------- erros e cabeçalhos ----------

test('JSON malformado → 400 em JSON, sem stack nem caminho do disco', comServidor({}, async (s) => {
  const r = await s.req('POST', '/api/login', '{"email": ');
  assert.equal(r.status, 400);
  assert.match(r.cab.get('content-type'), /application\/json/);
  assert.deepEqual(r.json, { erro: 'Corpo da requisição inválido.' });
  assert.doesNotMatch(r.texto, /node_modules|body-parser|at |\.js|C:\\|SyntaxError/);
}));

test('corpo maior que 10 KB → 413 em JSON', comServidor({}, async (s) => {
  const r = await s.req('POST', '/api/login', { email: 'a@b.com', senha: 'x'.repeat(20_000) });
  assert.equal(r.status, 413);
  assert.deepEqual(r.json, { erro: 'Requisição grande demais.' });
}));

test('rota /api inexistente → 404 em JSON', comServidor({}, async (s) => {
  const r = await s.req('GET', '/api/nao-existe');
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { erro: 'Rota não encontrada.' });
}));

test('erro interno → 500 genérico (sem vazar nada) e detalhe só no log', async () => {
  const logados = [];
  const s = await criar({ registrarErro: (e) => logados.push(e) });
  try {
    await cadastrar(s);
    const login = await s.req('POST', '/api/login', { email: 'ana@b.com', senha: 'senha-correta-1' });
    assert.equal(login.status, 200);
    // Simula falha do banco: cookie válido + banco fechado → a consulta de sessão explode
    const cookie = 'sid=qualquer-coisa';
    s.db.close();
    const r = await s.req('GET', '/api/clientes', undefined, { Cookie: cookie });
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { erro: 'Erro interno. Tente novamente.' });
    assert.doesNotMatch(r.texto, /database|sqlite|node_modules|C:\\|at /i);
    assert.equal(logados.length, 1); // o detalhe foi para o log do servidor
  } finally { s.fechar(); }
});

test('cabeçalhos de segurança: helmet, CSP restritiva, no-store e sem x-powered-by', comServidor({}, async (s) => {
  const r = await s.req('GET', '/api/me');
  assert.equal(r.cab.get('x-powered-by'), null);
  assert.equal(r.cab.get('x-content-type-options'), 'nosniff');
  assert.equal(r.cab.get('cache-control'), 'no-store');
  assert.match(r.cab.get('content-security-policy'), /default-src 'none'/);
  assert.match(r.cab.get('content-security-policy'), /frame-ancestors 'none'/);
  // CSP exatamente restrita: nenhuma origem liberada, nada de 'unsafe-inline' nem 'self'
  const csp = r.cab.get('content-security-policy');
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|script-src|style-src|img-src|font-src|https:/);
  assert.equal(csp, "default-src 'none';frame-ancestors 'none';base-uri 'none';form-action 'none'");
  assert.ok(r.cab.get('strict-transport-security'));
  assert.ok(r.cab.get('referrer-policy'));
}));

// ---------- cadastro: modos, enumeração, senha ----------

test('produção: cadastro FECHADO por padrão (403), mesmo com dados válidos', comServidor({ producao: true, cadastro: {} }, async (s) => {
  assert.deepEqual((await s.req('GET', '/api/cadastro/modo')).json, { modo: 'fechado' });
  const r = await cadastrar(s);
  assert.equal(r.status, 403);
  assert.equal(s.db.prepare('SELECT count(*) n FROM usuarios').get().n, 0);
}));

test('dev: cadastro aberto por padrão; modo informado ao front', comServidor({ cadastro: {} }, async (s) => {
  assert.deepEqual((await s.req('GET', '/api/cadastro/modo')).json, { modo: 'aberto' });
  assert.equal((await cadastrar(s)).status, 201);
}));

test('convite: sem código ou com código errado → 403; com código certo → 201', comServidor(
  { producao: true, cadastro: { codigoConvite: 'convite-secreto-123' } },
  async (s) => {
    assert.deepEqual((await s.req('GET', '/api/cadastro/modo')).json, { modo: 'convite' });
    const dados = { nome: 'Ana Silva', email: 'ana@b.com', senha: 'senha-correta-1' };
    assert.equal((await s.req('POST', '/api/cadastro', dados)).status, 403);
    assert.equal((await s.req('POST', '/api/cadastro', { ...dados, convite: 'errado' })).status, 403);
    assert.equal((await s.req('POST', '/api/cadastro', { ...dados, convite: 12345 })).status, 403);
    assert.equal((await s.req('POST', '/api/cadastro', { ...dados, convite: 'convite-secreto-123' })).status, 201);
    assert.equal(s.db.prepare('SELECT count(*) n FROM usuarios').get().n, 1);
  }
));

test('convite: e-mail já cadastrado e e-mail novo recebem a MESMA resposta sem o código (não dá para sondar)', comServidor(
  { producao: true, cadastro: { codigoConvite: 'convite-secreto-123' } },
  async (s) => {
    const dados = { nome: 'Ana Silva', senha: 'senha-correta-1', convite: 'convite-secreto-123' };
    await s.req('POST', '/api/cadastro', { ...dados, email: 'existe@b.com' });
    const a = await s.req('POST', '/api/cadastro', { nome: 'Ana Silva', senha: 'senha-correta-1', email: 'existe@b.com' });
    const b = await s.req('POST', '/api/cadastro', { nome: 'Ana Silva', senha: 'senha-correta-1', email: 'novo@b.com' });
    assert.equal(a.status, 403);
    assert.deepEqual(a.json, b.json);
  }
));

test('CODIGO_CONVITE curto demais é rejeitado na configuração', () => {
  const db = abrirBanco(':memory:');
  assert.throws(() => criarApp({ db, origens: [], producao: true, cadastro: { codigoConvite: 'curto' } }), /12 caracteres/);
});

test('cadastro não revela e-mail existente: resposta idêntica e a conta original fica intacta', comServidor({}, async (s) => {
  const novo = await cadastrar(s, 'ana@b.com', 'senha-correta-1');
  const repetido = await cadastrar(s, 'ana@b.com', 'outra-senha-9999');
  const repetidoMaiuscula = await cadastrar(s, 'ANA@b.com', 'outra-senha-9999');
  assert.equal(novo.status, 201);
  assert.equal(repetido.status, 201);
  assert.equal(repetidoMaiuscula.status, 201);
  assert.deepEqual(repetido.json, novo.json);
  assert.equal(novo.json.id, undefined); // não expõe ids
  assert.equal(s.db.prepare('SELECT count(*) n FROM usuarios').get().n, 1);
  assert.equal((await logar(s, 'ana@b.com', 'senha-correta-1')).status, 200);  // senha original continua valendo
  assert.equal((await logar(s, 'ana@b.com', 'outra-senha-9999')).status, 401); // quem repetiu o cadastro não toma a conta
}));

test('senha: máximo de 72 bytes (limite do bcrypt), contando acentos', comServidor({}, async (s) => {
  const dados = { nome: 'Ana Silva', email: 'ana@b.com' };
  assert.equal((await s.req('POST', '/api/cadastro', { ...dados, senha: 'a'.repeat(73) })).status, 400);
  assert.equal((await s.req('POST', '/api/cadastro', { ...dados, senha: 'é'.repeat(40) })).status, 400); // 40 chars = 80 bytes
  assert.equal((await s.req('POST', '/api/cadastro', { ...dados, senha: 'a'.repeat(72) })).status, 201);
  assert.equal((await s.req('POST', '/api/cadastro', { ...dados, email: 'b@b.com', senha: 'curta' })).status, 400);
}));

test('login com senha > 72 bytes ou e-mail gigante → 401 genérico, sem derrubar o servidor', comServidor({}, async (s) => {
  await cadastrar(s);
  const r1 = await s.req('POST', '/api/login', { email: 'ana@b.com', senha: 'senha-correta-1'.padEnd(200, 'x') });
  const r2 = await s.req('POST', '/api/login', { email: `${'a'.repeat(300)}@b.com`, senha: 'qualquer' });
  assert.equal(r1.status, 401);
  assert.equal(r2.status, 401);
  assert.equal((await logar(s)).status, 200);
}));

// ---------- limite por IP ----------

test('limite por IP no login: só FALHAS contam; ao estourar → 429 em JSON', comServidor({ limites: { login: { limit: 3 } } }, async (s) => {
  await cadastrar(s);
  for (let i = 0; i < 5; i++) assert.equal((await logar(s)).status, 200); // sucessos não contam
  for (let i = 0; i < 3; i++) assert.equal((await logar(s, `x${i}@b.com`, 'errada-123')).status, 401);
  const r = await logar(s, 'y@b.com', 'errada-123');
  assert.equal(r.status, 429);
  assert.match(r.json.erro, /Muitas requisições/);
}));

test('limite por IP no cadastro → 429 ao estourar', comServidor({ limites: { cadastro: { limit: 2 } } }, async (s) => {
  assert.equal((await cadastrar(s, 'a@b.com')).status, 201);
  assert.equal((await cadastrar(s, 'b@b.com')).status, 201);
  assert.equal((await cadastrar(s, 'c@b.com')).status, 429);
  assert.equal(s.db.prepare('SELECT count(*) n FROM usuarios').get().n, 2);
}));

// ---------- bloqueio progressivo por conta ----------

test('duracaoBloqueioMin: 0 até 4 falhas, depois 1, 2, 4, 8 e teto de 15 min', () => {
  assert.deepEqual([1, 2, 3, 4].map(duracaoBloqueioMin), [0, 0, 0, 0]);
  assert.deepEqual([5, 6, 7, 8, 9, 10, 50].map(duracaoBloqueioMin), [1, 2, 4, 8, 15, 15, 15]);
});

test('5 falhas bloqueiam a conta: até a senha CERTA é recusada (429 + Retry-After); depois do prazo volta', async () => {
  let agora = new Date('2026-11-20T12:00:00Z');
  const s = await criar({ relogio: () => agora });
  try {
    await cadastrar(s);
    for (let i = 0; i < 4; i++) assert.equal((await logar(s, 'ana@b.com', 'errada-123')).status, 401);
    assert.equal((await logar(s, 'ana@b.com', 'errada-123')).status, 401); // a 5ª falha dispara o bloqueio

    const bloqueada = await logar(s, 'ana@b.com', 'senha-correta-1'); // senha certa, mas bloqueada
    assert.equal(bloqueada.status, 429);
    assert.match(bloqueada.json.erro, /1 minuto/);
    assert.ok(Number(bloqueada.cab.get('retry-after')) > 0 && Number(bloqueada.cab.get('retry-after')) <= 60);

    agora = new Date(agora.getTime() + 61_000); // passou 1 minuto
    assert.equal((await logar(s, 'ana@b.com', 'senha-correta-1')).status, 200);
  } finally { s.fechar(); }
});

test('bloqueio PROGRESSIVO: cada nova falha depois do prazo dobra o tempo (1 → 2 → 4 min)', async () => {
  let agora = new Date('2026-11-20T12:00:00Z');
  const s = await criar({ relogio: () => agora });
  const avancar = (seg) => { agora = new Date(agora.getTime() + seg * 1000); };
  try {
    await cadastrar(s);
    for (let i = 0; i < 5; i++) await logar(s, 'ana@b.com', 'errada-123'); // bloqueio de 1 min
    avancar(61);
    assert.equal((await logar(s, 'ana@b.com', 'errada-123')).status, 401);  // 6ª falha → 2 min
    assert.match((await logar(s, 'ana@b.com', 'senha-correta-1')).json.erro, /2 minutos/);
    avancar(121);
    assert.equal((await logar(s, 'ana@b.com', 'errada-123')).status, 401);  // 7ª falha → 4 min
    assert.match((await logar(s, 'ana@b.com', 'senha-correta-1')).json.erro, /4 minutos/);
    avancar(241);
    assert.equal((await logar(s, 'ana@b.com', 'senha-correta-1')).status, 200);
  } finally { s.fechar(); }
});

test('login certo zera o contador de falhas', comServidor({}, async (s) => {
  await cadastrar(s);
  for (let i = 0; i < 4; i++) await logar(s, 'ana@b.com', 'errada-123');
  assert.equal((await logar(s)).status, 200);                      // zera
  for (let i = 0; i < 4; i++) await logar(s, 'ana@b.com', 'errada-123');
  assert.equal((await logar(s)).status, 200);                      // 4 + 4 falhas, mas nunca 5 seguidas
}));

test('e-mail INEXISTENTE é bloqueado igual (não dá para descobrir quem tem conta) e ignora maiúsculas', async () => {
  const s = await criar();
  try {
    await cadastrar(s);
    const existente = [];
    const fantasma = [];
    for (let i = 0; i < 6; i++) {
      existente.push((await logar(s, 'ana@b.com', 'errada-123')).status);
      fantasma.push((await logar(s, 'ninguem@b.com', 'errada-123')).status);
    }
    assert.deepEqual(existente, [401, 401, 401, 401, 401, 429]);
    assert.deepEqual(fantasma, existente);
    assert.equal((await logar(s, 'ANA@B.COM', 'senha-correta-1')).status, 429); // outra grafia, mesma conta
    const a = await logar(s, 'ana@b.com', 'x'); const b = await logar(s, 'ninguem@b.com', 'x');
    assert.deepEqual(a.json, b.json);
  } finally { s.fechar(); }
});

test('o bloqueio sobrevive a reinício (fica no banco)', async () => {
  const db = abrirBanco(':memory:');
  const a = await criar({ db });
  try {
    await cadastrar(a);
    for (let i = 0; i < 5; i++) await logar(a, 'ana@b.com', 'errada-123');
  } finally { a.fechar(); }
  const b = await criar({ db }); // "reinicia": app novo, mesmo banco
  try {
    assert.equal((await logar(b, 'ana@b.com', 'senha-correta-1')).status, 429);
  } finally { b.fechar(); }
});

test('sem novas falhas por 24h o contador recomeça (não acumula para sempre)', async () => {
  let agora = new Date('2026-11-20T12:00:00Z');
  const s = await criar({ relogio: () => agora });
  try {
    await cadastrar(s);
    for (let i = 0; i < 4; i++) await logar(s, 'ana@b.com', 'errada-123');
    agora = new Date(agora.getTime() + 25 * 3600_000);
    for (let i = 0; i < 4; i++) assert.equal((await logar(s, 'ana@b.com', 'errada-123')).status, 401); // 1..4 de novo
    assert.equal((await logar(s)).status, 200);
    assert.equal(s.db.prepare('SELECT count(*) n FROM tentativas_login').get().n, 0); // sucesso apaga o registro
  } finally { s.fechar(); }
});

// ---------- bcrypt ----------

test('produção usa bcrypt custo 12; dev/testes usam o BCRYPT_COST do ambiente', async () => {
  const prod = await criar({ producao: true });
  try {
    await cadastrar(prod);
    assert.match(prod.db.prepare('SELECT senha_hash h FROM usuarios').get().h, /^\$2[aby]\$12\$/);
  } finally { prod.fechar(); }

  const dev = await criar({});
  try {
    await cadastrar(dev);
    assert.match(dev.db.prepare('SELECT senha_hash h FROM usuarios').get().h, /^\$2[aby]\$04\$/); // .env.test: BCRYPT_COST=4
  } finally { dev.fechar(); }
});

test('produção recusa custo de bcrypt abaixo de 12', () => {
  const db = abrirBanco(':memory:');
  assert.throws(() => criarApp({ db, origens: [], producao: true, custoBcrypt: 10 }), /custo do bcrypt/);
});

test('hash antigo (custo menor) é refeito no login certo; login errado não mexe no hash', async () => {
  const db = abrirBanco(':memory:');
  const antigo = bcrypt.hashSync('senha-correta-1', 4);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana Silva', 'ana@b.com', ?)").run(antigo);
  const s = await criar({ db, custoBcrypt: 6 });
  try {
    assert.equal((await logar(s, 'ana@b.com', 'errada-123')).status, 401);
    assert.equal(db.prepare('SELECT senha_hash h FROM usuarios').get().h, antigo);
    assert.equal((await logar(s)).status, 200);
    const novo = db.prepare('SELECT senha_hash h FROM usuarios').get().h;
    assert.match(novo, /^\$2[aby]\$06\$/);
    assert.equal(await bcrypt.compare('senha-correta-1', novo), true); // a mesma senha continua valendo
    assert.equal((await logar(s)).status, 200);
  } finally { s.fechar(); }
});
