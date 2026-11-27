import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { abrirBanco } from './db.js';
import { subir, CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarCofre } from './lib/cofre.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarMetaProvider } from './lib/whatsapp/meta.js';

// W5: fluxo de configuração da API oficial (salvar identificadores, VALIDAR de verdade, enviar teste por modelo, ativar).
const TOKEN = 'EAAG-token-de-teste-0123456789abcdef';
const FONE_ID = '109876543210987';
const VERSAO = 'v23.0';
const AGORA = new Date('2026-12-07T15:00:00Z');
const SENHA = '12345678';

async function metaFalsa() {
  const log = [];
  const estado = { enviar: 'ok' };
  const srv = http.createServer((req, res) => {
    let t = '';
    req.on('data', (d) => { t += d; });
    req.on('end', () => {
      const corpo = t ? JSON.parse(t) : null;
      log.push({ m: req.method, u: req.url.split('?')[0], corpo });
      const json = (status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
      const erro = (status, code, message) => json(status, { error: { message, code } });
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return erro(401, 190, 'Invalid OAuth access token.');
      if (!req.url.startsWith(`/${VERSAO}/${FONE_ID}`)) return erro(400, 100, 'Unsupported get request.');
      if (req.method === 'GET') return json(200, { id: FONE_ID, display_phone_number: '+55 11 91234-5678', verified_name: 'Academia Alfa' });
      if (estado.enviar === 'janela') return erro(400, 131047, 'Re-engagement message');
      if (estado.enviar === 'lista') return erro(400, 131030, 'not in allowed list');
      return json(200, { messages: [{ id: `wamid.T${log.length}` }] });
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  return { estado, log, url: `http://127.0.0.1:${srv.address().port}`, fechar: () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); }) };
}

async function cenario() {
  const meta = await metaFalsa();
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  const provedores = { MOCK: criarMockProvider({ db, relogio: () => AGORA }), META_CLOUD: criarMetaProvider({ db, cofre, baseUrl: meta.url, versao: VERSAO, permitirLocal: true }) };
  const s = await subir(() => AGORA, { db, cripto, cofre, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
  const ids = (extra = {}) => admin('PUT', '/api/whatsapp/meta', { phoneNumberId: FONE_ID, wabaId: '209876543210987', ...extra });
  const validar = () => admin('POST', '/api/whatsapp/meta/validar', {});
  const estado = () => db.prepare('SELECT provedor, estado, numero, ligado, meta_validada_em v FROM whatsapp_conexoes WHERE owner_id = ?').get(dono);
  return { meta, db, cofre, s, admin, dono, ids, validar, estado, fechar: async () => { s.fechar(); await meta.fechar(); } };
}

test('salvar identificadores: só dígitos de 5 a 30; waba opcional; operador não; mudar o número invalida a validação anterior', async () => {
  const c = await cenario();
  try {
    let r = await c.ids();
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual([r.corpo.meta.phoneNumberId, r.corpo.meta.wabaId, r.corpo.meta.validadaEm], [FONE_ID, '209876543210987', null]);
    for (const phoneNumberId of ['', 'abc', '123', '1'.repeat(31), '12 345 678', 5, null, undefined, '1234a']) assert.equal((await c.ids({ phoneNumberId })).status, 400, String(phoneNumberId));
    for (const wabaId of ['abc', '1', '9'.repeat(31), 7]) assert.equal((await c.ids({ wabaId })).status, 400, String(wabaId));
    assert.equal((await c.ids({ wabaId: '' })).corpo.meta.wabaId, null, 'waba é opcional');
    await c.admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await c.s.entrar('caio@b.com', 'senha-operador-1');
    assert.equal((await op('PUT', '/api/whatsapp/meta', { phoneNumberId: FONE_ID })).status, 403);
    // validação anterior cai quando o número muda (mas não quando só se repete o mesmo)
    await c.ids();
    c.db.prepare("UPDATE whatsapp_conexoes SET meta_validada_em = '2026-12-07T10:00:00Z' WHERE owner_id = ?").run(c.dono);
    await c.ids();
    assert.equal(c.estado().v, '2026-12-07T10:00:00Z');
    await c.ids({ phoneNumberId: '999888777666555' });
    assert.equal(c.estado().v, null);
  } finally { await c.fechar(); }
});

test('validar: chamada REAL à Meta; sucesso grava a data; falha limpa a data e NUNCA aparece como sucesso; token não vaza', async () => {
  const c = await cenario();
  try {
    // sem nada configurado
    let r = await c.validar();
    assert.deepEqual([r.status, r.corpo.ok, r.corpo.codigo], [200, false, 'NAO_CONFIGURADO']);
    await c.ids();
    r = await c.validar();
    assert.deepEqual([r.corpo.ok, r.corpo.codigo], [false, 'SEM_TOKEN']);
    // token errado
    c.cofre.definir(c.dono, 'meta_token', 'EAAG-errado-0123456789', c.dono);
    r = await c.validar();
    assert.deepEqual([r.corpo.ok, r.corpo.codigo], [false, 'CREDENCIAL']);
    assert.equal(c.estado().v, null);
    assert.equal(c.meta.log.filter((l) => l.m === 'GET').length, 1);
    // token certo
    c.cofre.definir(c.dono, 'meta_token', TOKEN, c.dono);
    r = await c.validar();
    assert.deepEqual([r.corpo.ok, r.corpo.codigo, r.corpo.numero, r.corpo.nomeVerificado], [true, 'VALIDADA', '+5511912345678', 'Academia Alfa']);
    assert.equal(c.estado().v, AGORA.toISOString());
    assert.ok(!JSON.stringify(r.corpo).includes('EAAG'));
    assert.equal((await c.admin('GET', '/api/whatsapp')).corpo.meta.validadaEm, AGORA.toISOString());
    // a Meta passa a recusar (token revogado lá): a validação cai
    c.cofre.definir(c.dono, 'meta_token', 'EAAG-revogado-9876543210', c.dono);
    r = await c.validar();
    assert.equal(r.corpo.ok, false);
    assert.equal(c.estado().v, null);
  } finally { await c.fechar(); }
});

test('trocar o token no cofre derruba a validação (precisa validar de novo)', async () => {
  const c = await cenario();
  try {
    await c.ids();
    c.cofre.definir(c.dono, 'meta_token', TOKEN, c.dono);
    assert.equal((await c.validar()).corpo.ok, true);
    const r = await c.admin('PUT', '/api/cofre/meta_token', { segredo: 'EAAG-novo-token-0123456789', senhaAtual: SENHA });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(c.estado().v, null);
  } finally { await c.fechar(); }
});

test('teste de envio por MODELO (hello_world): só validado, sempre para o WhatsApp da empresa, resultado real', async () => {
  const c = await cenario();
  try {
    await c.ids();
    c.cofre.definir(c.dono, 'meta_token', TOKEN, c.dono);
    assert.equal((await c.admin('POST', '/api/whatsapp/meta/teste', {})).status, 409, 'sem validar');
    await c.validar();
    let r = await c.admin('POST', '/api/whatsapp/meta/teste', {});
    assert.deepEqual([r.status, r.corpo.ok], [200, true]);
    const envio = c.meta.log.find((l) => l.m === 'POST');
    assert.deepEqual(envio.corpo, { messaging_product: 'whatsapp', recipient_type: 'individual', to: '5511988887777', type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } });
    // número no corpo da requisição é ignorado: o destino é sempre o da empresa
    await c.admin('POST', '/api/whatsapp/meta/teste', { para: '5511000000000' });
    assert.ok(c.meta.log.filter((l) => l.m === 'POST').every((l) => l.corpo.to === '5511988887777'));
    c.meta.estado.enviar = 'lista';
    r = await c.admin('POST', '/api/whatsapp/meta/teste', {});
    assert.deepEqual([r.corpo.ok, r.corpo.motivo], [false, 'DESTINO_NAO_AUTORIZADO']);
    assert.ok(r.corpo.mensagem.length > 10);
    // sem WhatsApp da empresa
    await c.admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '', chavePix: 'alfa@pix.com' });
    if (c.db.prepare('SELECT whatsapp_empresa w FROM config_conta WHERE owner_id = ?').get(c.dono)?.w) c.db.prepare('UPDATE config_conta SET whatsapp_empresa = NULL WHERE owner_id = ?').run(c.dono);
    assert.equal((await c.admin('POST', '/api/whatsapp/meta/teste', {})).status, 409);
  } finally { await c.fechar(); }
});

test('ativar: troca para a API oficial, conecta com o número REAL da Meta, liga sem ciência de risco; texto fora da janela falha com motivo', async () => {
  const c = await cenario();
  try {
    await c.ids();
    c.cofre.definir(c.dono, 'meta_token', TOKEN, c.dono);
    assert.equal((await c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'META_CLOUD' })).status, 409, 'sem validar não troca');
    await c.validar();
    assert.equal((await c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'META_CLOUD' })).status, 200);
    let r = await c.admin('POST', '/api/whatsapp/atualizar', {});
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual([r.corpo.estado, r.corpo.numero, r.corpo.risco], ['CONECTADO', '+5511912345678', null]);
    r = await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    assert.equal(r.status, 200);
    r = await c.admin('POST', '/api/whatsapp/teste', {});
    assert.deepEqual([r.status, r.corpo.ok], [200, true]);
    c.meta.estado.enviar = 'janela';
    r = await c.admin('POST', '/api/whatsapp/teste', {});
    assert.deepEqual([r.corpo.ok, r.corpo.motivo], [false, 'FORA_JANELA']);
    // ao perder a credencial, "atualizar" desconecta e desliga: nunca fica "conectado" com a Meta recusando
    c.cofre.definir(c.dono, 'meta_token', 'EAAG-revogado-9876543210', c.dono);
    r = await c.admin('POST', '/api/whatsapp/atualizar', {});
    assert.equal(r.corpo.estado, 'DESCONECTADO');
    assert.equal(c.estado().ligado, 0);
    // identificadores não mudam com a API oficial conectada
    await c.admin('POST', '/api/whatsapp/atualizar', {});
  } finally { await c.fechar(); }
});

test('identificadores não podem mudar enquanto a API oficial está conectada', async () => {
  const c = await cenario();
  try {
    await c.ids();
    c.cofre.definir(c.dono, 'meta_token', TOKEN, c.dono);
    await c.validar();
    await c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'META_CLOUD' });
    await c.admin('POST', '/api/whatsapp/atualizar', {});
    assert.equal(c.estado().estado, 'CONECTADO');
    assert.equal((await c.ids({ phoneNumberId: '999888777666555' })).status, 409);
    assert.equal(c.db.prepare('SELECT meta_phone_number_id p FROM whatsapp_conexoes WHERE owner_id = ?').get(c.dono).p, FONE_ID);
  } finally { await c.fechar(); }
});
