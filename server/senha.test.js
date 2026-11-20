import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarEmailArquivo, criarEmailNulo, criarEmailSmtp } from './lib/email.js';
import { criarLogger } from './lib/logger.js';
import { INTERVALO_MIN_MS, MAX_POR_HORA, MSG_ESQUECI, MSG_LINK_INVALIDO, VALIDADE_MIN } from './routes/senha.js';
import { subir } from './test-utils.js';

const APP_URL = 'https://app.exemplo.com';
const J = { 'Content-Type': 'application/json' };

// Sobe o app com e-mail "caixa de entrada falsa", tarefas em segundo plano controláveis e relógio fixo.
async function criar({ agora = new Date('2026-11-20T12:00:00Z'), ...extra } = {}) {
  const caixa = [];
  const fila = []; // tarefas em segundo plano: só rodam quando o teste manda, para provar que ficam para DEPOIS da resposta
  const relogio = { agora };
  const email = { nome: 'falso', async enviar(m) { caixa.push(m); } };
  const s = await subir(() => relogio.agora, { email, appUrl: APP_URL, agendar: (t) => { fila.push(t); }, ...extra });
  const post = async (caminho, corpo, cab = {}, cookie = '') => {
    const r = await fetch(s.base + caminho, { method: 'POST', headers: { ...J, ...cab, ...(cookie && { Cookie: cookie }) }, body: JSON.stringify(corpo) });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null, texto: t, h: r.headers };
  };
  return {
    ...s, caixa, relogio, post,
    esperar: async () => { await Promise.all(fila.splice(0).map((t) => t())); },
    avancar: (ms) => { relogio.agora = new Date(relogio.agora.getTime() + ms); },
    esqueci: async (email) => { const r = await post('/api/senha/esqueci', { email }); await s_esperar(); return r; },
  };
  async function s_esperar() { await Promise.all(fila.splice(0).map((t) => t())); }
}
const tokenDe = (msg) => /#redefinir\/([A-Za-z0-9_-]+)/.exec(msg.texto)?.[1];
const SENHA = 'SenhaAntiga123';
const NOVA = 'SenhaNovinha456';

// Cria uma conta (admin) com a senha conhecida e devolve utilitários
async function conta(c, email = 'ana@b.com') {
  const u = await c.novoUsuario(email); // senha '12345678'
  c.db.prepare('UPDATE usuarios SET senha_hash = ? WHERE email = ?').run(
    (await import('bcryptjs')).default.hashSync(SENHA, 4), email);
  return u;
}
const logar = (c, email, senha) => c.post('/api/login', { email, senha });

// ---------- pedir o link ----------

test('esqueci: e-mail EXISTENTE e INEXISTENTE recebem exatamente a mesma resposta (status e corpo)', async () => {
  const c = await criar();
  try {
    await conta(c);
    const a = await c.post('/api/senha/esqueci', { email: 'ana@b.com' });
    const b = await c.post('/api/senha/esqueci', { email: 'ninguem@b.com' });
    assert.equal(a.status, 202);
    assert.deepEqual(a.json, { mensagem: MSG_ESQUECI });
    assert.equal(b.status, a.status);            // mesmo STATUS
    assert.equal(b.texto, a.texto);              // e mesmo corpo, byte a byte
    await c.esperar();
    assert.equal(c.caixa.length, 1);             // só quem tem conta recebe e-mail
    assert.equal(c.caixa[0].para, 'ana@b.com');
  } finally { c.fechar(); }
});

test('esqueci: o e-mail é enviado DEPOIS de responder (o tempo da resposta não revela nada)', async () => {
  const c = await criar();
  try {
    await conta(c);
    const r = await c.post('/api/senha/esqueci', { email: 'ana@b.com' });
    assert.equal(r.status, 202);
    assert.equal(c.caixa.length, 0);  // a resposta já saiu e nada foi enviado ainda...
    await c.esperar();
    assert.equal(c.caixa.length, 1);  // ...o envio roda em segundo plano
  } finally { c.fechar(); }
});

test('esqueci: e-mail normalizado (maiúsculas/espaços); formato inválido → 400', async () => {
  const c = await criar({ limites: { esqueci: { limit: 100 } } });
  try {
    await conta(c);
    assert.equal((await c.esqueci('  ANA@B.com ')).status, 202);
    assert.equal(c.caixa.length, 1);
    for (const lixo of ['', 'sem-arroba', 'a@b', 123, null, undefined, {}, [], 'x'.repeat(300) + '@b.com']) {
      assert.equal((await c.post('/api/senha/esqueci', { email: lixo })).status, 400, JSON.stringify(lixo)?.slice(0, 30));
    }
    assert.equal((await fetch(`${c.base}/api/senha/esqueci`, { method: 'POST', headers: J, body: '{}' })).status, 400);
  } finally { c.fechar(); }
});

test('o link usa APP_URL (config), o token vai no FRAGMENTO e é diferente a cada pedido', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    c.avancar(INTERVALO_MIN_MS + 1000);
    await c.esqueci('ana@b.com');
    const [m1, m2] = c.caixa;
    for (const m of [m1, m2]) {
      assert.match(m.texto, new RegExp(`${APP_URL.replace('.', '\\.')}/#redefinir/[A-Za-z0-9_-]{43}`)); // 32 bytes em base64url
      assert.ok(!/\?token=|\/redefinir\//.test(m.texto.replace(`${APP_URL}/#redefinir/`, '')));          // nunca na query/caminho
      assert.match(m.assunto, /Redefinir/);
      assert.match(m.texto, new RegExp(`${VALIDADE_MIN} minutos`));
    }
    assert.notEqual(tokenDe(m1), tokenDe(m2));
  } finally { c.fechar(); }
});

test('Host poisoning: cabeçalhos Host/X-Forwarded-Host forjados NÃO mudam o domínio do link', async () => {
  const c = await criar();
  try {
    await conta(c);
    const r = await c.post('/api/senha/esqueci', { email: 'ana@b.com' }, { 'X-Forwarded-Host': 'site-do-atacante.example', 'X-Forwarded-Proto': 'http', Origin: 'http://localhost:5173' });
    assert.equal(r.status, 202);
    await c.esperar();
    assert.match(c.caixa[0].texto, new RegExp(`^[\\s\\S]*${APP_URL.replace('.', '\\.')}/#redefinir/`));
    assert.doesNotMatch(c.caixa[0].texto, /atacante|http:\/\//);
  } finally { c.fechar(); }
});

test('o token NÃO fica no banco: só o SHA-256 dele; e o link é de uso restrito ao usuário certo', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    const token = tokenDe(c.caixa[0]);
    const linhas = c.db.prepare('SELECT * FROM senha_resets').all();
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0].token_hash, crypto.createHash('sha256').update(token).digest('hex'));
    assert.ok(!JSON.stringify(linhas).includes(token));
    // expira em 30 minutos exatos
    assert.equal(new Date(linhas[0].expira_em) - new Date(linhas[0].criado_em), VALIDADE_MIN * 60 * 1000);
  } finally { c.fechar(); }
});

test('anti-bombardeio: no mínimo 2 min entre e-mails e no máximo 5 por hora para a mesma conta (resposta continua igual)', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    const segundo = await c.esqueci('ana@b.com');   // logo em seguida
    assert.equal(segundo.status, 202);              // o atacante não percebe que foi barrado
    assert.equal(c.caixa.length, 1);
    for (let i = 1; i < MAX_POR_HORA; i++) { c.avancar(INTERVALO_MIN_MS + 1000); await c.esqueci('ana@b.com'); }
    assert.equal(c.caixa.length, MAX_POR_HORA);
    c.avancar(INTERVALO_MIN_MS + 1000);
    await c.esqueci('ana@b.com');                   // o 6º dentro da mesma hora
    assert.equal(c.caixa.length, MAX_POR_HORA);
    c.avancar(60 * 60 * 1000);                      // passou a hora
    await c.esqueci('ana@b.com');
    assert.equal(c.caixa.length, MAX_POR_HORA + 1);
  } finally { c.fechar(); }
});

test('só o link MAIS RECENTE vale: pedir de novo invalida o anterior', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    c.avancar(INTERVALO_MIN_MS + 1000);
    await c.esqueci('ana@b.com');
    const [velho, novo] = c.caixa.map(tokenDe);
    assert.equal((await c.post('/api/senha/redefinir', { token: velho, novaSenha: NOVA })).status, 400);
    assert.equal((await c.post('/api/senha/redefinir', { token: novo, novaSenha: NOVA })).status, 200);
  } finally { c.fechar(); }
});

// ---------- usar o link ----------

test('redefinir: troca a senha, derruba TODAS as sessões, não loga sozinho e avisa por e-mail', async () => {
  const c = await criar();
  try {
    const sessao1 = await conta(c);
    const sessao2 = await c.entrar('ana@b.com', SENHA);
    assert.equal((await sessao1('GET', '/api/me')).status, 200);
    await c.esqueci('ana@b.com');
    const r = await c.post('/api/senha/redefinir', { token: tokenDe(c.caixa[0]), novaSenha: NOVA });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true });
    assert.equal(r.h.get('set-cookie'), null);                       // sem login automático
    assert.equal((await sessao1('GET', '/api/me')).status, 401);     // sessões antigas caíram
    assert.equal((await sessao2('GET', '/api/me')).status, 401);
    assert.equal((await logar(c, 'ana@b.com', SENHA)).status, 401);  // senha antiga morreu
    assert.equal((await logar(c, 'ana@b.com', NOVA)).status, 200);   // a nova funciona
    await c.esperar();
    assert.equal(c.caixa.length, 2);
    assert.match(c.caixa[1].assunto, /senha foi alterada/i);
    assert.doesNotMatch(c.caixa[1].texto, /#redefinir|http/);        // o aviso não carrega link nenhum
  } finally { c.fechar(); }
});

test('redefinir: uso ÚNICO — o mesmo link não funciona duas vezes', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    const token = tokenDe(c.caixa[0]);
    assert.equal((await c.post('/api/senha/redefinir', { token, novaSenha: NOVA })).status, 200);
    const de_novo = await c.post('/api/senha/redefinir', { token, novaSenha: 'OutraSenha789!' });
    assert.equal(de_novo.status, 400);
    assert.equal(de_novo.json.erro, MSG_LINK_INVALIDO);
    assert.equal((await logar(c, 'ana@b.com', 'OutraSenha789!')).status, 401);
    assert.equal((await logar(c, 'ana@b.com', NOVA)).status, 200);
  } finally { c.fechar(); }
});

test('redefinir: 10 pedidos SIMULTÂNEOS com o mesmo link → exatamente 1 sucesso', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    const token = tokenDe(c.caixa[0]);
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => c.post('/api/senha/redefinir', { token, novaSenha: `Senha-Simultanea-${i}` })));
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    assert.equal(rs.filter((r) => r.status === 400).length, 9);
    const vencedora = rs.findIndex((r) => r.status === 200);
    assert.equal((await logar(c, 'ana@b.com', `Senha-Simultanea-${vencedora}`)).status, 200);
  } finally { c.fechar(); }
});

test('redefinir: link expira em 30 min (1 segundo antes vale; 1 segundo depois não)', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    const token = tokenDe(c.caixa[0]);
    c.avancar(VALIDADE_MIN * 60 * 1000 + 1000);
    const r = await c.post('/api/senha/redefinir', { token, novaSenha: NOVA });
    assert.equal(r.status, 400);
    assert.equal(r.json.erro, MSG_LINK_INVALIDO);
    assert.equal((await logar(c, 'ana@b.com', SENHA)).status, 200); // nada mudou

    c.avancar(INTERVALO_MIN_MS);
    await c.esqueci('ana@b.com');
    const novo = tokenDe(c.caixa[1]);
    c.avancar(VALIDADE_MIN * 60 * 1000 - 1000);
    assert.equal((await c.post('/api/senha/redefinir', { token: novo, novaSenha: NOVA })).status, 200);
  } finally { c.fechar(); }
});

test('redefinir: token inexistente, adulterado, formato inválido ou tipo errado → mesma resposta genérica', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    const bom = tokenDe(c.caixa[0]);
    const ruins = [crypto.randomBytes(32).toString('base64url'), bom.slice(0, -1) + (bom.endsWith('A') ? 'B' : 'A'), bom.slice(1), `${bom}x`, '', 'curto', 'a'.repeat(200), "' OR 1=1 --", '../../etc/passwd', 123, null, undefined, [bom], { $ne: null }];
    const corpos = new Set();
    for (const token of ruins) {
      const r = await c.post('/api/senha/redefinir', { token, novaSenha: NOVA });
      assert.equal(r.status, 400, JSON.stringify(token)?.slice(0, 30));
      corpos.add(r.texto);
    }
    assert.equal(corpos.size, 1);   // nenhuma resposta diferente que ensine algo
    assert.equal((await logar(c, 'ana@b.com', SENHA)).status, 200);
  } finally { c.fechar(); }
});

test('redefinir: senha fraca/curta/longa → 400 e o link NÃO é gasto (dá para tentar de novo)', async () => {
  const c = await criar();
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    const token = tokenDe(c.caixa[0]);
    for (const novaSenha of ['curta', '', 'a'.repeat(73), 'é'.repeat(40), 12345678, null, undefined]) {
      assert.equal((await c.post('/api/senha/redefinir', { token, novaSenha })).status, 400, String(novaSenha).slice(0, 10));
    }
    assert.equal((await logar(c, 'ana@b.com', SENHA)).status, 200);                 // senha antiga intacta
    assert.equal((await c.post('/api/senha/redefinir', { token, novaSenha: NOVA })).status, 200); // o link ainda servia
  } finally { c.fechar(); }
});

test('redefinir: limpa o bloqueio por tentativas (quem provou o e-mail volta a poder entrar)', async () => {
  const c = await criar();
  try {
    await conta(c);
    for (let i = 0; i < 5; i++) await logar(c, 'ana@b.com', `errada-${i}-xxxxx`);
    assert.equal((await logar(c, 'ana@b.com', SENHA)).status, 429);   // bloqueada
    await c.esqueci('ana@b.com');
    assert.equal((await c.post('/api/senha/redefinir', { token: tokenDe(c.caixa[0]), novaSenha: NOVA })).status, 200);
    assert.equal((await logar(c, 'ana@b.com', NOVA)).status, 200);    // sem esperar o bloqueio acabar
  } finally { c.fechar(); }
});

test('redefinir: o link de uma conta nunca altera a senha de outra', async () => {
  const c = await criar();
  try {
    await conta(c, 'ana@b.com');
    await conta(c, 'bia@b.com');
    await c.esqueci('ana@b.com');
    await c.post('/api/senha/redefinir', { token: tokenDe(c.caixa[0]), novaSenha: NOVA });
    assert.equal((await logar(c, 'bia@b.com', SENHA)).status, 200);   // Bia intacta
    assert.equal((await logar(c, 'ana@b.com', NOVA)).status, 200);
  } finally { c.fechar(); }
});

// ---------- trocar a senha logado ----------

test('alterar: exige a senha atual; troca, derruba as OUTRAS sessões, mantém esta e avisa por e-mail', async () => {
  const c = await criar();
  try {
    const eu = await conta(c);
    const outra = await c.entrar('ana@b.com', SENHA);   // outro dispositivo
    const r = await eu('POST', '/api/senha/alterar', { senhaAtual: SENHA, novaSenha: NOVA });
    assert.equal(r.status, 200);
    assert.equal((await eu('GET', '/api/me')).status, 200);       // esta sessão continua (cookie novo)
    assert.equal((await outra('GET', '/api/me')).status, 401);    // a outra caiu
    assert.equal((await logar(c, 'ana@b.com', SENHA)).status, 401);
    assert.equal((await logar(c, 'ana@b.com', NOVA)).status, 200);
    await c.esperar();
    assert.match(c.caixa.at(-1).assunto, /senha foi alterada/i);
  } finally { c.fechar(); }
});

test('alterar: senha atual errada → 403 (não 401, que o front leria como logout) e conta para o bloqueio; nova inválida/igual → 400; sem login → 401', async () => {
  const c = await criar();
  try {
    const eu = await conta(c);
    assert.equal((await eu('POST', '/api/senha/alterar', { senhaAtual: SENHA, novaSenha: 'curta' })).status, 400);
    assert.equal((await eu('POST', '/api/senha/alterar', { senhaAtual: SENHA, novaSenha: SENHA })).status, 400);
    for (const corpo of [{}, { senhaAtual: '', novaSenha: NOVA }, { senhaAtual: 123, novaSenha: NOVA }]) {
      assert.equal((await eu('POST', '/api/senha/alterar', corpo)).status, 400, JSON.stringify(corpo));
    }
    const codigos = [];
    for (let i = 0; i < 6; i++) codigos.push((await eu('POST', '/api/senha/alterar', { senhaAtual: `errada-${i}-xxxxx`, novaSenha: NOVA })).status);
    assert.deepEqual(codigos, [403, 403, 403, 403, 403, 429]);                                // mesmo bloqueio do login
    assert.equal((await eu('POST', '/api/senha/alterar', { senhaAtual: SENHA, novaSenha: NOVA })).status, 429); // até a certa
    assert.equal((await c.post('/api/senha/alterar', { senhaAtual: SENHA, novaSenha: NOVA })).status, 401);   // sem cookie
  } finally { c.fechar(); }
});

test('alterar: invalida os links de redefinição pendentes', async () => {
  const c = await criar();
  try {
    const eu = await conta(c);
    await c.esqueci('ana@b.com');
    const token = tokenDe(c.caixa[0]);
    await eu('POST', '/api/senha/alterar', { senhaAtual: SENHA, novaSenha: NOVA });
    assert.equal((await c.post('/api/senha/redefinir', { token, novaSenha: 'OutraSenha789!' })).status, 400);
  } finally { c.fechar(); }
});

// ---------- limites por IP ----------

test('limite por IP: esqueci (10/h) e redefinir (falhas) → 429', async () => {
  const c = await criar({ limites: { esqueci: { limit: 3 }, redefinir: { limit: 3 } } });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await c.post('/api/senha/esqueci', { email: `x${i}@b.com` })).status, 202);
    assert.equal((await c.post('/api/senha/esqueci', { email: 'x9@b.com' })).status, 429);
    for (let i = 0; i < 3; i++) assert.equal((await c.post('/api/senha/redefinir', { token: crypto.randomBytes(32).toString('base64url'), novaSenha: NOVA })).status, 400);
    assert.equal((await c.post('/api/senha/redefinir', { token: crypto.randomBytes(32).toString('base64url'), novaSenha: NOVA })).status, 429);
  } finally { c.fechar(); }
});

// ---------- falha de e-mail e logs ----------

test('se o provedor de e-mail falha, o usuário não percebe (resposta igual) e o erro vai ao log sem dados', async () => {
  const linhas = [];
  const logger = criarLogger({ nivel: 'debug', escrever: (l) => linhas.push(l) });
  const email = { nome: 'quebrado', async enviar() { throw new Error('SMTP caiu ao enviar para ana@b.com com token ' + 'A'.repeat(43)); } };
  const c = await criar({ email, logger });
  try {
    await conta(c);
    const r = await c.post('/api/senha/esqueci', { email: 'ana@b.com' });
    await c.esperar();
    assert.equal(r.status, 202);
    const tudo = linhas.join('\n');
    assert.ok(tudo.includes('email_redefinicao_falhou'));
    assert.doesNotMatch(tudo, /ana@b\.com|A{43}/);
  } finally { c.fechar(); }
});

test('logs de um fluxo completo: sem e-mail, senha nem token; com os eventos de segurança', async () => {
  const linhas = [];
  const logger = criarLogger({ nivel: 'debug', escrever: (l) => linhas.push(l) });
  const c = await criar({ logger });
  try {
    await conta(c);
    await c.esqueci('ana@b.com');
    const token = tokenDe(c.caixa[0]);
    await c.post('/api/senha/redefinir', { token, novaSenha: NOVA });
    const eu = await c.entrar('ana@b.com', NOVA); // a redefinição derrubou a sessão anterior
    await eu('POST', '/api/senha/alterar', { senhaAtual: NOVA, novaSenha: 'OutraSenha789!' });
    await c.post('/api/senha/redefinir', { token: 'x'.repeat(43), novaSenha: NOVA });
    await c.esperar();
    const tudo = linhas.join('\n');
    for (const proibido of ['ana@b.com', token, NOVA, SENHA, 'OutraSenha789!', '12345678']) assert.ok(!tudo.includes(proibido), `vazou no log: ${proibido.slice(0, 12)}`);
    const msgs = linhas.map((l) => JSON.parse(l).msg);
    for (const evento of ['senha_reset_solicitado', 'senha_redefinida', 'senha_alterada']) assert.ok(msgs.includes(evento), evento);
  } finally { c.fechar(); }
});

// ---------- provedores de e-mail ----------

test('SMTP: monta a mensagem só em texto, com remetente e destinatário; recusa header injection', async () => {
  const enviadas = [];
  const smtp = criarEmailSmtp({ remetente: 'Recarga <nao-responda@exemplo.com>', transporte: { sendMail: async (m) => { enviadas.push(m); } } });
  await smtp.enviar({ para: 'ana@b.com', assunto: 'Oi', texto: 'corpo' });
  assert.deepEqual(enviadas[0], { from: 'Recarga <nao-responda@exemplo.com>', to: 'ana@b.com', subject: 'Oi', text: 'corpo' });
  assert.equal(enviadas[0].html, undefined);
  for (const para of ['ana@b.com\r\nBcc: vitima@x.com', 'a@b.com, c@d.com', 'a@b.com;c@d.com', '<a@b.com>', 'semarroba', '', null]) {
    await assert.rejects(() => smtp.enviar({ para, assunto: 'x', texto: 'y' }), /Destinatário/, String(para).slice(0, 20));
  }
  await assert.rejects(() => smtp.enviar({ para: 'a@b.com', assunto: 'x\r\nBcc: v@x.com', texto: 'y' }), /Assunto/);
  assert.throws(() => criarEmailSmtp({ remetente: 'x@y.com' }), /SMTP_URL/);
  assert.throws(() => criarEmailSmtp({ transporte: {}, remetente: 'a@b.com\r\nBcc: v@x.com' }), /EMAIL_REMETENTE/);
});

test('arquivo (dev): grava o e-mail em disco e RECUSA rodar em produção', async () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'emails-'));
  const arq = criarEmailArquivo({ pasta });
  await arq.enviar({ para: 'ana@b.com', assunto: 'Teste', texto: 'olá' });
  const [f] = fs.readdirSync(pasta);
  assert.match(fs.readFileSync(path.join(pasta, f), 'utf8'), /Para: ana@b\.com[\s\S]*Assunto: Teste[\s\S]*olá/);
  assert.throws(() => criarEmailArquivo({ pasta, producao: true }), /só para desenvolvimento/);
});

test('nulo: descarta e registra sem o conteúdo (que teria o link)', async () => {
  const linhas = [];
  const nulo = criarEmailNulo(criarLogger({ nivel: 'debug', escrever: (l) => linhas.push(l) }));
  await nulo.enviar({ para: 'ana@b.com', assunto: 'Redefinir', texto: 'link https://x/#redefinir/' + 'A'.repeat(43) });
  assert.equal(linhas.length, 1);
  assert.doesNotMatch(linhas[0], /ana@b\.com|redefinir\/|A{43}/);
});
