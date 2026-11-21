import test from 'node:test';
import assert from 'node:assert/strict';
import { ORIGEM, SENHA, USUARIO, subirAdm } from './teste-util.js';

const J = (cliente, caminho, corpo) => cliente('POST', caminho, corpo);

test('fluxo feliz: senha → código → sessão com cookie estrito; alerta com "Não fui eu"', async () => {
  const s = await subirAdm();
  try {
    const { cliente, a, b } = await s.entrar();
    assert.equal(a.status, 200);
    assert.equal(a.corpo.etapa, 'codigo');
    assert.equal(b.status, 200);
    assert.equal(b.corpo.usuario.username, USUARIO);
    assert.match(b.set, /HttpOnly/i);
    assert.match(b.set, /SameSite=Strict/i);
    assert.ok(!/Max-Age|Expires/i.test(b.set), 'cookie de sessão: sem "lembrar-me"');
    assert.ok(!/__Host-/.test(b.set), 'em dev o prefixo __Host- não é usado (sem HTTPS)');

    const st = await cliente('GET', '/api/adm/sessao');
    assert.equal(st.corpo.autenticado, true);
    assert.equal(st.corpo.confirmado, true, 'o login (senha + código) já vale como confirmação de identidade por 10 min');
    assert.equal(st.corpo.doisFatores, true);

    await s.esperar();
    assert.equal(s.caixa.length, 1);
    const m = s.caixa[0];
    assert.equal(m.para, 'dono@exemplo.com');
    assert.match(m.texto, /https:\/\/painel\.exemplo\.com\/acesso-restrito#nao-fui-eu\/[A-Za-z0-9_-]{43}/);
    assert.ok(!m.texto.includes(SENHA) && !m.texto.includes('127.0.0.1'), 'sem senha nem IP completo no e-mail');
    assert.match(m.texto, /127\.0\.x\.x/);
  } finally { s.fechar(); }
});

test('NEUTRO: usuário errado, senha errada e conta nem configurada dão EXATAMENTE a mesma resposta', async () => {
  const s = await subirAdm();
  const vazio = await subirAdm({ configurar: false });
  try {
    const c = s.novoCliente();
    const r1 = await J(c, '/api/adm/login', { username: 'outra.pessoa', senha: SENHA });
    const r2 = await J(c, '/api/adm/login', { username: USUARIO, senha: 'senha errada mesmo assim' });
    const r3 = await J(vazio.novoCliente(), '/api/adm/login', { username: USUARIO, senha: SENHA });
    for (const r of [r1, r2, r3]) { assert.equal(r.status, 401); assert.deepEqual(r.corpo, { erro: 'Usuário ou senha incorretos.' }); }
    s.adm.exec('DELETE FROM adm_tentativas'); // isola do bloqueio: aqui só interessa a resposta
    for (const lixo of [{}, { username: 1, senha: 2 }, { username: USUARIO }, { username: 'x'.repeat(5000), senha: 'y'.repeat(5000) }, { username: [USUARIO], senha: [SENHA] }]) {
      const r = await J(c, '/api/adm/login', lixo);
      assert.deepEqual([r.status, r.corpo.erro], [401, 'Usuário ou senha incorretos.']);
      s.adm.exec('DELETE FROM adm_tentativas');
    }
    // o desafio nunca é emitido sem credencial correta
    assert.equal(s.adm.prepare('SELECT count(*) AS n FROM adm_login_pendente').get().n, 0);
  } finally { s.fechar(); vazio.fechar(); }
});

test('código errado: resposta neutra; ANTI-REPLAY: o mesmo código não vale duas vezes', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    s.avancar(31_000);
    const { corpo: { desafio } } = await J(c, '/api/adm/login', { username: USUARIO, senha: SENHA });
    const ruim = await J(c, '/api/adm/login/2fa', { desafio, codigo: '000000' });
    assert.deepEqual([ruim.status, ruim.corpo], [401, { erro: 'Código inválido ou expirado.' }]);
    const bom = s.codigo();
    assert.equal((await J(c, '/api/adm/login/2fa', { desafio, codigo: bom })).status, 200);

    // novo login logo em seguida com o MESMO código (ainda dentro da janela): recusado
    const c2 = s.novoCliente();
    const { corpo: { desafio: d2 } } = await J(c2, '/api/adm/login', { username: USUARIO, senha: SENHA });
    assert.equal((await J(c2, '/api/adm/login/2fa', { desafio: d2, codigo: bom })).status, 401);
    // e o desafio já usado também não serve de novo, nem com código novo
    s.avancar(31_000);
    assert.equal((await J(c, '/api/adm/login/2fa', { desafio, codigo: s.codigo() })).status, 401);
    // o código do passo seguinte funciona no desafio novo
    assert.equal((await J(c2, '/api/adm/login/2fa', { desafio: d2, codigo: s.codigo() })).status, 200);
  } finally { s.fechar(); }
});

test('código simultâneo: duas requisições com o mesmo código, só uma entra', async () => {
  const s = await subirAdm();
  try {
    s.avancar(31_000);
    const cs = [s.novoCliente(), s.novoCliente()];
    const ds = await Promise.all(cs.map((c) => J(c, '/api/adm/login', { username: USUARIO, senha: SENHA })));
    const codigo = s.codigo();
    const rs = await Promise.all(cs.map((c, i) => J(c, '/api/adm/login/2fa', { desafio: ds[i].corpo.desafio, codigo })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 401]);
  } finally { s.fechar(); }
});

test('desafio: 5 tentativas e morre (mesmo com o código certo depois); expira em 5 min', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    s.avancar(31_000);
    const { corpo: { desafio } } = await J(c, '/api/adm/login', { username: USUARIO, senha: SENHA });
    for (let i = 0; i < 5; i += 1) assert.equal((await J(c, '/api/adm/login/2fa', { desafio, codigo: '111111' })).status, 401);
    s.adm.exec('DELETE FROM adm_tentativas'); // isola do bloqueio de conta: aqui só o limite do desafio
    assert.equal((await J(c, '/api/adm/login/2fa', { desafio, codigo: s.codigo() })).status, 401, 'depois de 5 erros nem o certo vale');

    const c2 = s.novoCliente();
    s.avancar(60 * 60 * 1000); // fora de qualquer bloqueio
    const { corpo: { desafio: d2 } } = await J(c2, '/api/adm/login', { username: USUARIO, senha: SENHA });
    s.avancar(5 * 60 * 1000 + 1000);
    assert.equal((await J(c2, '/api/adm/login/2fa', { desafio: d2, codigo: s.codigo() })).status, 401, 'desafio expirado');
    for (const lixo of [undefined, 'inexistente', 123, 'x'.repeat(500)]) {
      s.adm.exec('DELETE FROM adm_tentativas');
      assert.equal((await J(c2, '/api/adm/login/2fa', { desafio: lixo, codigo: s.codigo() })).status, 401);
    }
  } finally { s.fechar(); }
});

test('BLOQUEIO progressivo: 5 falhas → 429 mesmo com a senha certa; libera com o tempo; dobra; alerta 1x', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    for (let i = 0; i < 5; i += 1) assert.equal((await J(c, '/api/adm/login', { username: USUARIO, senha: `errada ${i}` })).status, 401);
    const bloq = await J(c, '/api/adm/login', { username: USUARIO, senha: SENHA });
    assert.equal(bloq.status, 429);
    assert.ok(Number(bloq.h.get('retry-after')) > 0);
    assert.match(bloq.corpo.erro, /Muitas tentativas/);
    assert.equal((await J(c, '/api/adm/login/2fa', { desafio: 'x', codigo: s.codigo() })).status, 429, 'a 2ª etapa também respeita o bloqueio');

    s.avancar(61_000);
    assert.equal((await J(c, '/api/adm/login', { username: USUARIO, senha: 'errada 6' })).status, 401); // 6ª falha: bloqueia 2 min
    s.avancar(61_000);
    assert.equal((await J(c, '/api/adm/login', { username: USUARIO, senha: SENHA })).status, 429, 'ainda bloqueado (2 min)');
    s.avancar(61_000);
    assert.equal((await J(c, '/api/adm/login', { username: USUARIO, senha: SENHA })).status, 200);

    await s.esperar();
    const alertas = s.caixa.filter((m) => /Tentativas suspeitas/.test(m.assunto));
    assert.equal(alertas.length, 1, 'alerta de bloqueio limitado a 1 por hora');
    assert.ok(s.eventos.listar().some((e) => e.tipo === 'bloqueio'));
  } finally { s.fechar(); }
});

test('login com sucesso zera o contador de falhas', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    for (let i = 0; i < 4; i += 1) await J(c, '/api/adm/login', { username: USUARIO, senha: `errada ${i}` });
    assert.equal((await s.entrar(c)).b.status, 200);
    for (let i = 0; i < 4; i += 1) assert.equal((await J(c, '/api/adm/login', { username: USUARIO, senha: `errada ${i}` })).status, 401, 'recomeçou do zero');
  } finally { s.fechar(); }
});

test('SESSÃO: ociosa 20 min cai; renova com uso; teto absoluto de 2 h; logout e revogação derrubam NA HORA', async () => {
  const s = await subirAdm();
  try {
    const { cliente: c } = await s.entrar();
    s.avancar(19 * 60_000);
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.autenticado, true);
    s.avancar(19 * 60_000); // 19 min depois do último uso: renovou
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.autenticado, true);
    s.avancar(21 * 60_000); // ocioso
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.autenticado, false);

    const { cliente: c2 } = await s.entrar();
    for (let i = 0; i < 7; i += 1) { s.avancar(18 * 60_000); await c2('GET', '/api/adm/sessao'); } // 126 min com uso contínuo
    assert.equal((await c2('GET', '/api/adm/sessao')).corpo.autenticado, false, 'passou de 2 h: acabou, mesmo ativa');

    const { cliente: c3 } = await s.entrar();
    assert.equal((await c3('POST', '/api/adm/logout', {})).status, 200);
    assert.equal((await c3('GET', '/api/adm/sessao')).corpo.autenticado, false);

    const { cliente: c4 } = await s.entrar();
    const cookie = c4.cookie();
    assert.equal(s.sessoes.revogarTodas('teste'), 1);
    const velho = s.novoCliente(); velho.definirCookie(cookie);
    assert.equal((await velho('GET', '/api/adm/sessao')).corpo.autenticado, false, 'cookie roubado não vale depois da revogação');
  } finally { s.fechar(); }
});

test('sessão: no máximo 5 abertas; cookie lixo/forjado = sem sessão (nunca 500)', async () => {
  const s = await subirAdm();
  try {
    const cs = [];
    for (let i = 0; i < 6; i += 1) cs.push((await s.entrar()).cliente);
    const estados = [];
    for (const c of cs) estados.push((await c('GET', '/api/adm/sessao')).corpo.autenticado);
    assert.deepEqual(estados, [false, true, true, true, true, true], 'a mais antiga caiu');

    const x = s.novoCliente();
    for (const lixo of ['adm_sessao=%', 'adm_sessao=%E0%A4%A', 'adm_sessao=abc', 'adm_sessao=', 'adm_sessao=' + 'a'.repeat(5000)]) {
      x.definirCookie(lixo);
      const r = await x('GET', '/api/adm/sessao');
      assert.deepEqual([r.status, r.corpo.autenticado], [200, false], lixo.slice(0, 20));
    }
  } finally { s.fechar(); }
});

test('só guarda HASH da sessão no banco (o token do cookie não aparece)', async () => {
  const s = await subirAdm();
  try {
    const { cliente } = await s.entrar();
    const token = cliente.cookie().split('=')[1];
    assert.ok(token.length >= 40);
    assert.ok(!JSON.stringify(s.adm.prepare('SELECT * FROM adm_sessoes').all()).includes(token));
  } finally { s.fechar(); }
});

test('CSRF: mutação sem Origin ou com Origin de outro site é recusada (403) antes de qualquer verificação', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    for (const cab of [{ Origin: 'https://site-malvado.com' }, { Origin: 'null' }, { Origin: '' }]) {
      const r = await c('POST', '/api/adm/login', { username: USUARIO, senha: SENHA }, cab);
      assert.equal(r.status, 403, JSON.stringify(cab));
    }
    const semOrigem = await fetch(`${s.base}/api/adm/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USUARIO, senha: SENHA }) });
    assert.equal(semOrigem.status, 403);
    assert.equal(s.adm.prepare('SELECT count(*) AS n FROM adm_login_pendente').get().n, 0);
    assert.equal(ORIGEM, 'http://localhost:5173');
  } finally { s.fechar(); }
});

test('STEP-UP: exige sessão; senha OU código errado recusa; certo vale 10 min e depois expira', async () => {
  const s = await subirAdm();
  try {
    assert.equal((await s.novoCliente()('POST', '/api/adm/step-up', { senha: SENHA, codigo: s.codigo() })).status, 401);
    const { cliente: c } = await s.entrar();
    s.avancar(31_000);
    assert.equal((await J(c, '/api/adm/step-up', { senha: 'errada', codigo: s.codigo() })).status, 401);
    // a tentativa com senha errada não pode ter "gasto" o código (o código só é consumido quando a senha confere)
    const usado = s.codigo();
    const { corpo } = await J(c, '/api/adm/step-up', { senha: SENHA, codigo: usado });
    assert.ok(corpo.ok, JSON.stringify(corpo));
    assert.equal((await J(c, '/api/adm/step-up', { senha: SENHA, codigo: usado })).status, 401, 'o mesmo código não confirma duas vezes');
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.confirmado, true);
    s.avancar(9 * 60_000);
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.confirmado, true);
    s.avancar(2 * 60_000);
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.confirmado, false, 'passou de 10 min');
  } finally { s.fechar(); }
});

test('"NÃO FUI EU": derruba todas as sessões, suspende a senha, uso único, expira em 24 h', async () => {
  const s = await subirAdm();
  try {
    const { cliente: c } = await s.entrar();
    await s.esperar();
    const token = /#nao-fui-eu\/([A-Za-z0-9_-]+)/.exec(s.caixa[0].texto)[1];
    assert.ok(!JSON.stringify(s.adm.prepare('SELECT * FROM adm_nao_fui_eu').all()).includes(token), 'só hash no banco');

    const anon = s.novoCliente();
    assert.equal((await J(anon, '/api/adm/nao-fui-eu', { token: 'inventado' })).status, 400);
    const ok = await J(anon, '/api/adm/nao-fui-eu', { token });
    assert.equal(ok.status, 200);
    assert.equal((await J(anon, '/api/adm/nao-fui-eu', { token })).status, 400, 'uso único');

    assert.equal((await c('GET', '/api/adm/sessao')).corpo.autenticado, false, 'sessão derrubada na hora');
    s.avancar(31_000);
    const tentativa = await J(anon, '/api/adm/login', { username: USUARIO, senha: SENHA });
    assert.deepEqual([tentativa.status, tentativa.corpo.suspenso], [403, true], 'senha certa NÃO entra enquanto suspenso');
    assert.equal(s.adm.prepare('SELECT count(*) AS n FROM adm_login_pendente WHERE usado_em IS NULL').get().n, 0, 'nenhum desafio novo emitido');
    await s.esperar();
    assert.ok(s.caixa.some((m) => /suspenso/i.test(m.assunto)));
  } finally { s.fechar(); }

  const s2 = await subirAdm();
  try {
    await s2.entrar(); await s2.esperar();
    const token = /#nao-fui-eu\/([A-Za-z0-9_-]+)/.exec(s2.caixa[0].texto)[1];
    s2.avancar(24 * 60 * 60 * 1000 + 1000);
    assert.equal((await J(s2.novoCliente(), '/api/adm/nao-fui-eu', { token })).status, 400, 'link vencido');
  } finally { s2.fechar(); }
});

test('IP permitido (opcional): quem está fora recebe 404 em tudo', async () => {
  const s = await subirAdm({ ipsPermitidos: ['203.0.113.9'] });
  try {
    const c = s.novoCliente();
    for (const [m, p, corpo] of [['GET', '/api/adm/sessao'], ['POST', '/api/adm/login', { username: USUARIO, senha: SENHA }], ['POST', '/api/adm/nao-fui-eu', { token: 'x' }]]) {
      assert.equal((await c(m, p, corpo)).status, 404, p);
    }
  } finally { s.fechar(); }
  const s2 = await subirAdm({ ipsPermitidos: ['127.0.0.1'] });
  try { assert.equal((await s2.novoCliente()('GET', '/api/adm/sessao')).status, 200); } finally { s2.fechar(); }
});

test('HISTÓRICO: só acrescenta (UPDATE/DELETE barrados), sem senha, usuário digitado nem IP completo', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    await J(c, '/api/adm/login', { username: 'tentativa.secreta', senha: 'senha-que-o-atacante-tentou' });
    await s.entrar(c);
    const eventos = s.eventos.listar();
    assert.ok(eventos.some((e) => e.tipo === 'login_falha') && eventos.some((e) => e.tipo === 'login_ok'));
    const dump = JSON.stringify(s.adm.prepare('SELECT * FROM adm_eventos_seguranca').all());
    for (const proibido of ['tentativa.secreta', 'senha-que-o-atacante-tentou', SENHA, '127.0.0.1', s.codigo()]) assert.ok(!dump.includes(proibido), `vazou ${proibido}`);
    assert.throws(() => s.adm.prepare("UPDATE adm_eventos_seguranca SET tipo = 'x'").run(), /somente de acréscimo/);
    assert.throws(() => s.adm.prepare('DELETE FROM adm_eventos_seguranca').run(), /somente de acréscimo/);
  } finally { s.fechar(); }
});

test('falha ao enviar o alerta NUNCA derruba o login', async () => {
  const s = await subirAdm({ email: { nome: 'quebrado', async enviar() { throw new Error('SMTP fora do ar'); } } });
  try {
    const { b } = await s.entrar();
    assert.equal(b.status, 200);
    await s.esperar(); // não pode lançar
  } finally { s.fechar(); }
});
