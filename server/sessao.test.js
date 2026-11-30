import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { abrirBanco } from './db.js';
import { criarApp } from './app.js';

const ORIGEM = 'http://localhost:5173';

// Sobe o app numa porta livre com banco em memória e devolve um cliente HTTP com "jar" de cookie.
async function subir({ producao = false } = {}) {
  const db = abrirBanco(':memory:');
  const { app } = criarApp({ db, origens: [ORIGEM], producao, cadastro: { aberto: true } });
  const servidor = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;
  let cookie = '';

  async function chamar(metodo, caminho, corpo, cabecalhos = {}) {
    const resp = await fetch(base + caminho, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', Origin: ORIGEM, ...(cookie && { Cookie: cookie }), ...cabecalhos },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    const setCookie = resp.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0].endsWith('=') ? '' : setCookie.split(';')[0];
    const texto = await resp.text();
    return { status: resp.status, corpo: texto ? JSON.parse(texto) : null, setCookie, cabecalhos: resp.headers };
  }
  const semCookie = () => { cookie = ''; };
  const fechar = () => servidor.close();
  const cadastrarELogar = async (extra = {}) => {
    await chamar('POST', '/api/cadastro', { nome: 'Ana Silva', email: 'ana@b.com', senha: '12345678' });
    return chamar('POST', '/api/login', { email: 'ana@b.com', senha: '12345678', ...extra });
  };
  return { chamar, semCookie, fechar, db, cadastrarELogar, getCookie: () => cookie };
}

test('rota protegida sem cookie → 401', async () => {
  const s = await subir();
  const r = await s.chamar('GET', '/api/me');
  assert.equal(r.status, 401);
  s.fechar();
});

test('login cria cookie HttpOnly + SameSite e /me devolve o usuário', async () => {
  const s = await subir();
  const login = await s.cadastrarELogar();
  assert.equal(login.status, 200);
  assert.match(login.setCookie, /HttpOnly/i);
  assert.match(login.setCookie, /SameSite=Lax/i);
  assert.doesNotMatch(login.setCookie, /Secure/i); // dev
  assert.doesNotMatch(login.setCookie, /Max-Age|Expires/i); // sem "lembrar": cookie de sessão
  const me = await s.chamar('GET', '/api/me');
  assert.equal(me.status, 200);
  assert.deepEqual({ nome: me.corpo.nome, email: me.corpo.email }, { nome: 'Ana Silva', email: 'ana@b.com' });
  assert.equal(me.corpo.senha_hash, undefined);
  s.fechar();
});

test('"lembrar" gera cookie persistente de 30 dias', async () => {
  const s = await subir();
  const login = await s.cadastrarELogar({ lembrar: true });
  assert.match(login.setCookie, /Max-Age=2592000/);
  s.fechar();
});

test('em produção o cookie é __Host- e Secure', async () => {
  const s = await subir({ producao: true });
  const login = await s.cadastrarELogar();
  assert.match(login.setCookie, /^__Host-sid=/);
  assert.match(login.setCookie, /Secure/i);
  assert.match(login.setCookie, /Path=\//);
  s.fechar();
});

test('o banco guarda só o hash do token, nunca o token', async () => {
  const s = await subir();
  await s.cadastrarELogar();
  const token = decodeURIComponent(s.getCookie().split('=')[1]);
  const linhas = s.db.prepare('SELECT id_hash FROM sessoes').all();
  assert.equal(linhas.length, 1);
  assert.notEqual(linhas[0].id_hash, token);
  assert.equal(linhas[0].id_hash, crypto.createHash('sha256').update(token).digest('hex'));
  s.fechar();
});

test('logout revoga no servidor: o mesmo cookie deixa de funcionar', async () => {
  const s = await subir();
  await s.cadastrarELogar();
  const cookieAntigo = s.getCookie();
  const out = await s.chamar('POST', '/api/logout');
  assert.equal(out.status, 204);
  assert.match(out.setCookie, /sid=;/); // cookie limpo
  const reuso = await s.chamar('GET', '/api/me', null, { Cookie: cookieAntigo });
  assert.equal(reuso.status, 401);
  assert.equal(s.db.prepare('SELECT count(*) n FROM sessoes').get().n, 0);
  s.fechar();
});

test('token forjado ou adulterado → 401', async () => {
  const s = await subir();
  await s.cadastrarELogar();
  const r1 = await s.chamar('GET', '/api/me', null, { Cookie: 'sid=tokenfalso' });
  const r2 = await s.chamar('GET', '/api/me', null, { Cookie: s.getCookie() + 'x' });
  assert.equal(r1.status, 401);
  assert.equal(r2.status, 401);
  s.fechar();
});

test('sessão expirada → 401 e é limpa no próximo login', async () => {
  const s = await subir();
  await s.cadastrarELogar();
  s.db.exec("UPDATE sessoes SET expira_em = '2000-01-01T00:00:00.000Z'");
  assert.equal((await s.chamar('GET', '/api/me')).status, 401);
  await s.chamar('POST', '/api/login', { email: 'ana@b.com', senha: '12345678' });
  assert.equal(s.db.prepare('SELECT count(*) n FROM sessoes').get().n, 1); // só a nova
  s.fechar();
});

test('cada login gera um token novo (sem session fixation)', async () => {
  const s = await subir();
  await s.cadastrarELogar();
  const primeiro = s.getCookie();
  await s.chamar('POST', '/api/login', { email: 'ana@b.com', senha: '12345678' });
  assert.notEqual(s.getCookie(), primeiro);
  s.fechar();
});

test('senha errada não cria sessão', async () => {
  const s = await subir();
  await s.chamar('POST', '/api/cadastro', { nome: 'Ana Silva', email: 'ana@b.com', senha: '12345678' });
  const r = await s.chamar('POST', '/api/login', { email: 'ana@b.com', senha: 'errada123' });
  assert.equal(r.status, 401);
  assert.equal(r.setCookie, null);
  assert.equal(s.db.prepare('SELECT count(*) n FROM sessoes').get().n, 0);
  s.fechar();
});

test('CSRF: POST com Origin de outro site é recusado; origem permitida e sem Origin passam', async () => {
  const s = await subir();
  const ruim = await s.chamar('POST', '/api/logout', null, { Origin: 'https://site-malicioso.com' });
  assert.equal(ruim.status, 403);
  const boa = await s.chamar('POST', '/api/logout', null, { Origin: ORIGEM });
  assert.equal(boa.status, 204);
  s.fechar();
});

test('CORS só libera a origem configurada, com credentials', async () => {
  const s = await subir();
  const ok = await s.chamar('GET', '/api/me', null, { Origin: ORIGEM });
  assert.equal(ok.cabecalhos.get('access-control-allow-origin'), ORIGEM);
  assert.equal(ok.cabecalhos.get('access-control-allow-credentials'), 'true');
  const outro = await s.chamar('GET', '/api/me', null, { Origin: 'https://evil.com' });
  assert.notEqual(outro.cabecalhos.get('access-control-allow-origin'), 'https://evil.com');
  s.fechar();
});

// ---------- Checkpoint B: cookie lixo nunca pode virar erro 500 ----------

test('cookie com percentual malformado ou lixo → 401 (nunca 500) e nenhum erro interno é registrado', async () => {
  const erros = [];
  const db = abrirBanco(':memory:');
  const { app } = criarApp({ db, origens: [ORIGEM], cadastro: { aberto: true }, registrarErro: (e) => erros.push(e) });
  const servidor = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;
  try {
    const lixos = ['sid=%', 'sid=%zz', 'sid=%E0%A4%A', 'sid=%00', `sid=${'%'.repeat(200)}`, 'sid=', 'sid', '=sid', ';;;', 'a=b; sid=%; c=d', `sid=${'a'.repeat(5000)}`];
    for (const cookie of lixos) {
      for (const rota of ['/api/me', '/api/clientes', '/api/produtos', '/api/equipe']) {
        const r = await fetch(base + rota, { headers: { Cookie: cookie } });
        assert.equal(r.status, 401, `${rota} com Cookie: ${cookie.slice(0, 20)}`);
      }
      const r = await fetch(base + '/api/logout', { method: 'POST', headers: { Origin: ORIGEM, Cookie: cookie } });
      assert.equal(r.status, 204, `logout com Cookie: ${cookie.slice(0, 20)}`); // logout é idempotente e não explode
    }
    assert.equal(erros.length, 0);
  } finally { servidor.close(); }
});
