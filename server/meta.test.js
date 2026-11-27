import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { abrirBanco } from './db.js';
import { CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCripto } from './lib/cripto.js';
import { criarCofre } from './lib/cofre.js';
import { criarMetaProvider } from './lib/whatsapp/meta.js';
import { validarProvedor } from './lib/whatsapp/provider.js';

// W2: provedor da API oficial da Meta (WhatsApp Cloud API). Testado contra um servidor Meta FALSO que confere token, caminho e corpo,
// seguindo a documentação pública. NÃO é teste contra a Meta real (isso depende das credenciais da empresa).
const TOKEN = 'EAAG-token-de-teste-0123456789abcdef';
const OUTRO_TOKEN = 'EAAG-outro-token-9876543210fedcba';
const FONE_ID = '109876543210987';
const OUTRO_FONE_ID = '555666777888999';
const VERSAO = 'v23.0';

async function metaFalsa(opcoes = {}) {
  const log = [];
  const estado = { enviar: 'ok', numero: '+55 11 91234-5678', ...opcoes };
  const srv = http.createServer((req, res) => {
    let t = '';
    req.on('data', (d) => { t += d; });
    req.on('end', () => {
      const corpo = t ? JSON.parse(t) : null;
      log.push({ m: req.method, u: req.url, auth: req.headers.authorization, corpo });
      const json = (status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
      const erro = (status, code, message) => json(status, { error: { message, type: 'OAuthException', code, fbtrace_id: 'trace' } });
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (token !== TOKEN && token !== OUTRO_TOKEN) return erro(401, 190, 'Invalid OAuth access token.');
      const [caminho, consulta] = req.url.split('?');
      const m = /^\/(v[\d.]+)\/(\d+)(\/messages)?$/.exec(caminho);
      if (!m || m[1] !== VERSAO) return erro(400, 100, 'Unsupported request');
      const id = m[2];
      if (id !== FONE_ID && id !== OUTRO_FONE_ID) return erro(400, 100, 'Unsupported get request. Object with ID does not exist');
      if (id === FONE_ID && token !== TOKEN) return erro(403, 10, 'Permission denied');
      if (!m[3] && req.method === 'GET') {
        assert.match(consulta ?? '', /fields=/);
        return json(200, { id, display_phone_number: estado.numero, verified_name: 'Academia Alfa', quality_rating: 'GREEN' });
      }
      if (m[3] && req.method === 'POST') {
        if (estado.enviar === 'erro500') return erro(500, 2, 'Service temporarily unavailable');
        if (estado.enviar === 'janela') return erro(400, 131047, 'Re-engagement message');
        if (estado.enviar === 'limite') return erro(429, 130429, 'Rate limit hit');
        if (estado.enviar === 'lista') return erro(400, 131030, 'Recipient phone number not in allowed list');
        return json(200, { messaging_product: 'whatsapp', contacts: [{ input: corpo.to, wa_id: corpo.to }], messages: [{ id: `wamid.TESTE${log.length}` }] });
      }
      return erro(400, 100, 'Unsupported request');
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  return { estado, log, url: `http://127.0.0.1:${srv.address().port}`, fechar: () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); }) };
}

async function cenario(opcoes) {
  const meta = await metaFalsa(opcoes);
  const db = abrirBanco(':memory:');
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana', 'a@b.com', 'h'), ('Beto', 'b@b.com', 'h')").run();
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, meta_phone_number_id, meta_waba_id) VALUES (1, 'META_CLOUD', ?, '209876543210987')").run(FONE_ID);
  cofre.definir(1, 'meta_token', TOKEN, 1);
  const provedor = criarMetaProvider({ db, cofre, baseUrl: meta.url, versao: VERSAO, permitirLocal: true });
  return { meta, db, cofre, provedor, fechar: () => meta.fechar() };
}

test('contrato: cumpre a interface de provedor, não é banível, não é simulável e não tem QR', async () => {
  const c = await cenario();
  try {
    assert.equal(validarProvedor(c.provedor), c.provedor);
    assert.deepEqual([c.provedor.id, c.provedor.riscoBanimento, c.provedor.simulavel === true], ['META_CLOUD', false, false]);
    await assert.rejects(() => c.provedor.iniciarPareamento(1), (e) => e.codigo === 'SEM_QR');
  } finally { await c.fechar(); }
});

test('validarConexao: credencial boa → VALIDADA com número e nome verificado; chamada real ao número da empresa, com Bearer', async () => {
  const c = await cenario();
  try {
    const r = await c.provedor.validarConexao(1);
    assert.deepEqual([r.ok, r.codigo], [true, 'VALIDADA']);
    assert.equal(r.numero, '+5511912345678');
    assert.equal(r.nomeVerificado, 'Academia Alfa');
    assert.equal(c.meta.log.length, 1);
    assert.deepEqual([c.meta.log[0].m, c.meta.log[0].auth, c.meta.log[0].u.split('?')[0]], ['GET', `Bearer ${TOKEN}`, `/${VERSAO}/${FONE_ID}`]);
    assert.ok(!JSON.stringify(r).includes(TOKEN), 'token na resposta');
    assert.deepEqual(await c.provedor.estado(1), { conectado: true, estado: 'VALIDADA', numero: '+5511912345678' });
  } finally { await c.fechar(); }
});

test('validarConexao: cada falha tem o seu código e NUNCA aparece como sucesso', async () => {
  const c = await cenario();
  try {
    // sem configuração de número / sem token
    assert.equal((await c.provedor.validarConexao(2)).codigo, 'NAO_CONFIGURADO');
    c.db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, meta_phone_number_id) VALUES (2, 'META_CLOUD', ?)").run(OUTRO_FONE_ID);
    assert.equal((await c.provedor.validarConexao(2)).codigo, 'SEM_TOKEN');
    // token inválido (a Meta responde 401 / código 190)
    c.cofre.definir(2, 'meta_token', 'EAAG-token-errado', 2);
    const ruim = await c.provedor.validarConexao(2);
    assert.deepEqual([ruim.ok, ruim.codigo], [false, 'CREDENCIAL']);
    // identificador do número inexistente (400 / código 100)
    c.db.prepare("UPDATE whatsapp_conexoes SET meta_phone_number_id = '111222333444555' WHERE owner_id = 1").run();
    const conf = await c.provedor.validarConexao(1);
    assert.deepEqual([conf.ok, conf.codigo], [false, 'CONFIGURACAO']);
    // token sem permissão para esse número (403)
    c.db.prepare('UPDATE whatsapp_conexoes SET meta_phone_number_id = ? WHERE owner_id = 1').run(FONE_ID);
    c.cofre.definir(1, 'meta_token', OUTRO_TOKEN, 1);
    const perm = await c.provedor.validarConexao(1);
    assert.deepEqual([perm.ok, perm.codigo], [false, 'CREDENCIAL']);
    // Meta fora do ar / rede
    await c.meta.fechar();
    const rede = await c.provedor.validarConexao(1);
    assert.deepEqual([rede.ok, rede.codigo], [false, 'COMUNICACAO']);
    for (const r of [ruim, conf, perm, rede]) assert.ok(typeof r.mensagem === 'string' && r.mensagem.length > 10 && !r.mensagem.includes('EAAG'));
    assert.equal((await c.provedor.estado(1)).conectado, false);
  } finally { await c.fechar(); }
});

test('enviarTexto: POST /{id}/messages com o corpo oficial; número só com dígitos; devolve o id da mensagem (wamid)', async () => {
  const c = await cenario();
  try {
    const r = await c.provedor.enviarTexto({ dono: 1, para: '+55 (11) 91234-5678', texto: 'Olá, Cláudia! Sua mensalidade vence dia 30.' });
    assert.deepEqual([r.ok, r.id, r.imagemEnviada], [true, 'wamid.TESTE1', false]);
    const l = c.meta.log[0];
    assert.deepEqual([l.m, l.u, l.auth], ['POST', `/${VERSAO}/${FONE_ID}/messages`, `Bearer ${TOKEN}`]);
    assert.deepEqual(l.corpo, { messaging_product: 'whatsapp', recipient_type: 'individual', to: '5511912345678', type: 'text', text: { body: 'Olá, Cláudia! Sua mensalidade vence dia 30.', preview_url: false } });
  } finally { await c.fechar(); }
});

test('enviarTexto: nunca lança; cada problema vira { ok: false, motivo } e o token não vaza', async () => {
  const c = await cenario();
  try {
    const env = (para = '5511912345678') => c.provedor.enviarTexto({ dono: 1, para, texto: 'x' });
    for (const ruim of ['', '123', '1'.repeat(16), 'abc']) assert.deepEqual(await env(ruim), { ok: false, motivo: 'NUMERO' }, ruim);
    assert.equal(c.meta.log.length, 0, 'número inválido não chega à Meta');
    for (const [modo, motivo] of [['janela', 'FORA_JANELA'], ['limite', 'LIMITE'], ['lista', 'DESTINO_NAO_AUTORIZADO'], ['erro500', 'META']]) {
      c.meta.estado.enviar = modo;
      const r = await env();
      assert.deepEqual([r.ok, r.motivo], [false, motivo], modo);
      assert.ok(!JSON.stringify(r).includes(TOKEN));
    }
    c.cofre.definir(1, 'meta_token', 'EAAG-token-errado', 1);
    assert.equal((await env()).motivo, 'CREDENCIAL');
    c.cofre.revogar(1, 'meta_token', 1);
    assert.equal((await env()).motivo, 'SEM_TOKEN');
    assert.equal((await c.provedor.enviarTexto({ dono: 2, para: '5511912345678', texto: 'x' })).motivo, 'NAO_CONFIGURADO');
    await c.meta.fechar();
    c.cofre.definir(1, 'meta_token', TOKEN, 1);
    assert.equal((await env()).motivo, 'REDE');
  } finally { await c.fechar(); }
});

test('isolamento: cada empresa usa o SEU número e o SEU token; nada de uma vaza para a outra', async () => {
  const c = await cenario();
  try {
    c.db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, meta_phone_number_id) VALUES (2, 'META_CLOUD', ?)").run(OUTRO_FONE_ID);
    c.cofre.definir(2, 'meta_token', OUTRO_TOKEN, 2);
    assert.equal((await c.provedor.enviarTexto({ dono: 1, para: '5511912345678', texto: 'a' })).ok, true);
    assert.equal((await c.provedor.enviarTexto({ dono: 2, para: '5511912345678', texto: 'b' })).ok, true);
    assert.deepEqual(c.meta.log.map((l) => [l.u, l.auth]), [[`/${VERSAO}/${FONE_ID}/messages`, `Bearer ${TOKEN}`], [`/${VERSAO}/${OUTRO_FONE_ID}/messages`, `Bearer ${OUTRO_TOKEN}`]]);
  } finally { await c.fechar(); }
});

test('segurança: em produção a base é a da Meta (https) e destinos internos são recusados', async () => {
  const c = await cenario();
  try {
    const padrao = criarMetaProvider({ db: c.db, cofre: c.cofre });
    assert.equal(padrao.baseUrl, 'https://graph.facebook.com');
    // sem permitirLocal, o servidor local de teste é recusado (anti-SSRF herdado do HTTP seguro)
    const estrito = criarMetaProvider({ db: c.db, cofre: c.cofre, baseUrl: c.meta.url, versao: VERSAO });
    const r = await estrito.enviarTexto({ dono: 1, para: '5511912345678', texto: 'x' });
    assert.equal(r.ok, false);
    assert.equal(c.meta.log.length, 0);
  } finally { await c.fechar(); }
});
