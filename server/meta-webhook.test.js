import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente, CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarCofre } from './lib/cofre.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarMetaProvider } from './lib/whatsapp/meta.js';

// W3: webhook da Meta. GET de verificação (hub.challenge) + POST assinado (X-Hub-Signature-256 = HMAC-SHA256 do corpo BRUTO com o
// segredo do app, guardado no cofre). Sem assinatura válida NADA é processado.
const AGORA = new Date('2026-12-07T15:00:00Z');
const FONE_ID = '109876543210987';
const SEGREDO = 'segredo-do-app-meta-0123456789abcdef';
const assinar = (texto, segredo = SEGREDO) => `sha256=${crypto.createHmac('sha256', segredo).update(texto).digest('hex')}`;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

const status = (id, st, fone = FONE_ID) => ({ object: 'whatsapp_business_account', entry: [{ id: '209876543210987', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '551191234567', phone_number_id: fone }, statuses: [{ id, status: st, timestamp: '1796655600', recipient_id: '5511912345678' }] } }] }] });
const recebida = (de, texto, fone = FONE_ID) => ({ object: 'whatsapp_business_account', entry: [{ id: '209876543210987', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: fone }, contacts: [{ wa_id: de }], messages: [{ from: de, id: 'wamid.IN1', timestamp: '1796655600', type: 'text', text: { body: texto } }] } }] }] });

async function cenario() {
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  const provedores = { MOCK: criarMockProvider({ db, relogio: () => AGORA }), META_CLOUD: criarMetaProvider({ db, cofre }) };
  const s = await subir(() => AGORA, { db, cripto, cofre, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  await admin('GET', '/api/whatsapp'); // cria a conexão
  db.prepare('UPDATE whatsapp_conexoes SET meta_phone_number_id = ? WHERE owner_id = ?').run(FONE_ID, dono);
  cofre.definir(dono, 'meta_segredo_app', SEGREDO, dono);
  const gerar = async () => { const r = await admin('POST', '/api/whatsapp/meta/webhook', {}); assert.equal(r.status, 200, JSON.stringify(r.corpo)); return r.corpo; };
  const post = (token, corpo, cab = {}) => {
    const texto = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
    return fetch(`${s.base}/api/webhook/meta/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': assinar(texto), ...cab }, body: texto });
  };
  const get = (token, q) => fetch(`${s.base}/api/webhook/meta/${token}?${new URLSearchParams(q)}`);
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const cliente = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
  const msg = (id, extra = {}) => db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, criada_em, enviada_em, provedor_id) VALUES (?, ?, 'MANUAL', 'manual', 'ENVIADA', ?, ?, ?)").run(dono, cliente.id, AGORA.toISOString(), AGORA.toISOString(), id) && extra;
  const entrega = (id) => ({ ...db.prepare('SELECT entregue_em, lida_em FROM mensagens_outbox WHERE provedor_id = ?').get(id) });
  return { db, cofre, s, admin, dono, gerar, post, get, cliente, msg, entrega, fechar: () => s.fechar() };
}

test('gerar webhook: URL e token de verificação aparecem UMA vez; só o hash fica no banco; trocar invalida o anterior; operador não gera', async () => {
  const c = await cenario();
  try {
    const w = await c.gerar();
    const token = /\/api\/webhook\/meta\/([A-Za-z0-9_-]{43})$/.exec(w.url)?.[1];
    assert.ok(token, w.url);
    assert.equal(w.tokenVerificacao, token);
    assert.equal(c.db.prepare('SELECT meta_webhook_hash h FROM whatsapp_conexoes').get().h, sha(token));
    const banco = JSON.stringify(c.db.prepare('SELECT * FROM whatsapp_conexoes').all());
    assert.ok(!banco.includes(token), 'token em claro no banco');
    const api = (await c.admin('GET', '/api/whatsapp')).corpo;
    assert.deepEqual([api.meta.webhookConfigurado, api.meta.ultimoEventoEm, api.meta.phoneNumberId], [true, null, FONE_ID]);
    assert.ok(!JSON.stringify(api).includes(token), 'token devolvido de novo');
    // trocar: o antigo deixa de existir
    const w2 = await c.gerar();
    assert.notEqual(w2.url, w.url);
    assert.equal((await c.get(token, { 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '123' })).status, 404);
    await c.admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await c.s.entrar('caio@b.com', 'senha-operador-1');
    assert.equal((await op('POST', '/api/whatsapp/meta/webhook', {})).status, 403);
  } finally { c.fechar(); }
});

test('GET de verificação: devolve o challenge só com token certo e modo subscribe; challenge estranho é recusado', async () => {
  const c = await cenario();
  try {
    const { tokenVerificacao: t } = await c.gerar();
    const ok = await c.get(t, { 'hub.mode': 'subscribe', 'hub.verify_token': t, 'hub.challenge': '1158201444' });
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), '1158201444');
    assert.match(ok.headers.get('content-type'), /^text\/plain/);
    assert.equal((await c.get(t, { 'hub.mode': 'subscribe', 'hub.verify_token': 'x'.repeat(43), 'hub.challenge': '1' })).status, 403);
    assert.equal((await c.get(t, { 'hub.mode': 'unsubscribe', 'hub.verify_token': t, 'hub.challenge': '1' })).status, 403);
    assert.equal((await c.get(t, { 'hub.mode': 'subscribe', 'hub.challenge': '1' })).status, 403);
    assert.equal((await c.get(t, { 'hub.mode': 'subscribe', 'hub.verify_token': t, 'hub.challenge': '<script>alert(1)</script>' })).status, 400);
    assert.equal((await c.get(t, { 'hub.mode': 'subscribe', 'hub.verify_token': t })).status, 400);
    const outro = 'A'.repeat(43);
    assert.equal((await c.get(outro, { 'hub.mode': 'subscribe', 'hub.verify_token': outro, 'hub.challenge': '1' })).status, 404);
    assert.equal((await c.get('curto', { 'hub.mode': 'subscribe', 'hub.verify_token': 'curto', 'hub.challenge': '1' })).status, 404);
  } finally { c.fechar(); }
});

test('POST: sem assinatura válida NADA é processado (ausente, errada, segredo alheio, corpo adulterado, sem segredo no cofre)', async () => {
  const c = await cenario();
  try {
    const { tokenVerificacao: t } = await c.gerar();
    c.msg('wamid.A');
    const corpo = status('wamid.A', 'read');
    const texto = JSON.stringify(corpo);
    const tentativas = [
      c.post(t, corpo, { 'X-Hub-Signature-256': '' }),
      c.post(t, corpo, { 'X-Hub-Signature-256': 'sha256=' + 'a'.repeat(64) }),
      c.post(t, corpo, { 'X-Hub-Signature-256': assinar(texto, 'outro-segredo-qualquer') }),
      c.post(t, corpo, { 'X-Hub-Signature-256': assinar(texto).replace('sha256=', 'sha1=') }),
      c.post(t, corpo, { 'X-Hub-Signature-256': assinar(texto + ' ') }), // assinatura de outro corpo
    ];
    for (const r of await Promise.all(tentativas)) assert.equal((await r).status, 401);
    assert.deepEqual(c.entrega('wamid.A'), { entregue_em: null, lida_em: null });
    // sem segredo do app no cofre: nada é aceito, nem com "assinatura" calculada por quem adivinhasse
    c.cofre.revogar(c.dono, 'meta_segredo_app', c.dono);
    assert.equal((await c.post(t, corpo)).status, 401);
    assert.deepEqual(c.entrega('wamid.A'), { entregue_em: null, lida_em: null });
    assert.equal(c.db.prepare('SELECT meta_ultimo_evento_em u FROM whatsapp_conexoes').get().u, null);
    // token desconhecido
    assert.equal((await c.post('A'.repeat(43), corpo)).status, 404);
  } finally { c.fechar(); }
});

test('POST assinado: entregue/lida atualizam a fila (idempotente); id da empresa errada e número diferente são ignorados; registra o último evento', async () => {
  const c = await cenario();
  try {
    const { tokenVerificacao: t } = await c.gerar();
    c.msg('wamid.B');
    assert.equal((await c.post(t, status('wamid.B', 'sent'))).status, 200);
    assert.deepEqual(c.entrega('wamid.B'), { entregue_em: null, lida_em: null }, 'sent não é entrega');
    assert.equal((await c.post(t, status('wamid.B', 'delivered'))).status, 200);
    assert.deepEqual(c.entrega('wamid.B'), { entregue_em: AGORA.toISOString(), lida_em: null });
    assert.equal((await c.post(t, status('wamid.B', 'delivered'))).status, 200); // reenvio da Meta
    assert.equal((await c.post(t, status('wamid.B', 'read'))).status, 200);
    assert.deepEqual(c.entrega('wamid.B'), { entregue_em: AGORA.toISOString(), lida_em: AGORA.toISOString() });
    // outro número de telefone da Meta (não é o configurado): ignorado
    c.msg('wamid.C');
    assert.equal((await c.post(t, status('wamid.C', 'read', '999888777666555'))).status, 200);
    assert.deepEqual(c.entrega('wamid.C'), { entregue_em: null, lida_em: null });
    // lixo estrutural não derruba nem altera
    for (const lixo of [{}, { object: 'page' }, { object: 'whatsapp_business_account', entry: 'x' }, { object: 'whatsapp_business_account', entry: [null, 5, { changes: [{ field: 'outro', value: {} }, { field: 'messages' }] }] }]) {
      assert.equal((await c.post(t, lixo)).status, 200, JSON.stringify(lixo));
    }
    assert.equal((await c.admin('GET', '/api/whatsapp')).corpo.meta.ultimoEventoEm, AGORA.toISOString());
  } finally { c.fechar(); }
});

test('POST assinado: mensagem recebida "PARAR" vira opt-out do cliente; conversa comum não muda nada', async () => {
  const c = await cenario();
  try {
    const { tokenVerificacao: t } = await c.gerar();
    const optOut = () => c.db.prepare('SELECT opt_out_whatsapp o FROM clientes WHERE id = ?').get(c.cliente.id).o;
    assert.equal((await c.post(t, recebida('5511912345678', 'Oi, tudo bem?'))).status, 200);
    assert.equal(optOut(), 0);
    assert.equal((await c.post(t, recebida('5511999990000', 'PARAR'))).status, 200);
    assert.equal(optOut(), 0, 'outro número não afeta este cliente');
    assert.equal((await c.post(t, recebida('5511912345678', 'PARAR'))).status, 200);
    assert.equal(optOut(), 1);
    assert.equal((await c.post(t, recebida('5511912345678', 'PARAR'))).status, 200); // repetido: sem erro
  } finally { c.fechar(); }
});

test('isolamento: o webhook de uma empresa nunca altera mensagem de outra', async () => {
  const c = await cenario();
  try {
    const { tokenVerificacao: tA } = await c.gerar();
    // segunda empresa, com o SEU número, o SEU segredo e o SEU webhook
    const admin2 = await c.s.novoUsuario('beto@b.com');
    const dono2 = c.db.prepare("SELECT id FROM usuarios WHERE email = 'beto@b.com'").get().id;
    await admin2('GET', '/api/whatsapp');
    c.db.prepare("UPDATE whatsapp_conexoes SET meta_phone_number_id = '555666777888999' WHERE owner_id = ?").run(dono2);
    c.cofre.definir(dono2, 'meta_segredo_app', 'segredo-da-empresa-b-0123456789', dono2);
    const wB = (await admin2('POST', '/api/whatsapp/meta/webhook', {})).corpo;
    c.msg('wamid.DA-EMPRESA-A');
    const texto = JSON.stringify(status('wamid.DA-EMPRESA-A', 'read', '555666777888999'));
    const r = await fetch(`${c.s.base}/api/webhook/meta/${wB.tokenVerificacao}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': assinar(texto, 'segredo-da-empresa-b-0123456789') }, body: texto });
    assert.equal(r.status, 200);
    assert.deepEqual(c.entrega('wamid.DA-EMPRESA-A'), { entregue_em: null, lida_em: null });
    // e a assinatura da B não vale no webhook da A
    assert.equal((await c.post(tA, JSON.parse(texto), { 'X-Hub-Signature-256': assinar(texto, 'segredo-da-empresa-b-0123456789') })).status, 401);
  } finally { c.fechar(); }
});
