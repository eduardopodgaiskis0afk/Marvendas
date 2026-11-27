import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { abrirBanco } from './db.js';
import { MIGRACOES } from './bancos.js';
import { subir, CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarCofre, TIPOS } from './lib/cofre.js';
import { chavesDoSelo } from './lib/selo.js';
import { criarEvolutionGlobal, estadoEvolutionGlobal, publicarChavePublica, salvarEvolutionGlobal } from './lib/evolution-global.js';
import { CABECALHO_WEBHOOK, TIPO_TOKEN } from './lib/whatsapp/evolution-sistema.js';

// O2: a empresa conecta o WhatsApp por QR SEM informar servidor nem chave: o sistema cria a instância dela na Evolution GLOBAL.
// Contra uma Evolution FALSA que segue as regras conferidas no código oficial (auth.guard.ts: /instance/create só com a chave global;
// rotas com :instanceName aceitam o token da instância; instance.controller.ts: create aceita `token` e `webhook.headers`).
const CHAVE_GLOBAL = 'chave-global-da-plataforma-0123456789';
const QR = 'data:image/png;base64,QUJDREVGRw==';

async function evolutionFalsa() {
  const log = [];
  const inst = new Map(); // nome -> { token, state, webhook, ownerJid }
  const cfg = { create: 'ok', connectSemQr: false, cair: false };
  const srv = http.createServer((req, res) => {
    let t = '';
    req.on('data', (d) => { t += d; });
    req.on('end', () => {
      const corpo = t ? JSON.parse(t) : null;
      const [caminho, qs] = req.url.split('?');
      log.push({ m: req.method, caminho, apikey: req.headers.apikey, corpo });
      const json = (s, o) => { res.statusCode = s; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
      if (cfg.cair) return json(503, { error: 'fora' });
      const global = req.headers.apikey === CHAVE_GLOBAL;
      if (caminho === '/instance/create') {
        if (!global) return json(401, { status: 401, error: 'Unauthorized' });
        if (cfg.create === 'erro500') return json(500, { error: 'boom' });
        if (cfg.create === 'nome-de-outro') return json(400, { status: 400, error: 'Bad Request', response: { message: ['This name is already in use.'] } });
        if (inst.has(corpo.instanceName)) return json(400, { status: 400, error: 'Bad Request', response: { message: ['This name is already in use.'] } });
        inst.set(corpo.instanceName, { token: corpo.token, state: 'close', webhook: corpo.webhook, ownerJid: null });
        if (cfg.create === 'perder-resposta') { cfg.create = 'ok'; req.socket.destroy(); return undefined; }
        return json(201, { instance: { instanceName: corpo.instanceName, instanceId: 'x', status: 'close' }, hash: corpo.token, webhook: { webhookUrl: corpo.webhook?.url } });
      }
      if (caminho === '/instance/fetchInstances') {
        const nome = new URLSearchParams(qs).get('instanceName');
        const i = inst.get(nome);
        if (!global && (!i || i.token !== req.headers.apikey)) return json(401, { status: 401, error: 'Unauthorized' });
        return json(200, [{ name: nome, connectionStatus: i?.state, ownerJid: i?.ownerJid, token: i?.token }]);
      }
      const nome = decodeURIComponent(caminho.split('/').pop());
      const i = inst.get(nome);
      if (!global && (!i || i.token !== req.headers.apikey)) return json(401, { status: 401, error: 'Unauthorized' }); // guard: token da instância
      if (caminho.startsWith('/instance/connect/')) {
        if (i.state === 'open') return json(200, { instance: { instanceName: nome, state: 'open' } });
        i.state = 'connecting';
        return cfg.connectSemQr ? json(200, { count: 0 }) : json(200, { pairingCode: null, code: '2@abc', base64: QR, count: 1 });
      }
      if (caminho.startsWith('/instance/connectionState/')) return json(200, { instance: { instanceName: nome, state: i.state } });
      if (caminho.startsWith('/instance/logout/')) { i.state = 'close'; return json(200, { status: 'SUCCESS', error: false }); }
      if (caminho.startsWith('/instance/delete/')) { inst.delete(nome); return json(200, { status: 'SUCCESS', error: false }); }
      if (caminho.startsWith('/webhook/set/')) { i.webhook = corpo.webhook; return json(201, { webhook: { enabled: true } }); }
      if (caminho.startsWith('/message/sendText/')) {
        if (i.state !== 'open') return json(400, { error: 'not connected' });
        return json(201, { key: { id: `MSG${log.length}`, fromMe: true }, status: 'PENDING' });
      }
      return json(404, {});
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}`;
  return { log, inst, cfg, url, ler: (o) => { const i = inst.get(o); i.state = 'open'; i.ownerJid = '5511977776666@s.whatsapp.net'; }, fechar: () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); }) };
}

async function cenario({ configurar = true } = {}) {
  const evo = await evolutionFalsa();
  const db = abrirBanco(':memory:');
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  const selo = chavesDoSelo(crypto.randomBytes(32).toString('base64'));
  publicarChavePublica(plataforma, selo);
  if (configurar) salvarEvolutionGlobal(plataforma, { url: evo.url, chave: CHAVE_GLOBAL, permitirLocal: true });
  const evolutionGlobal = criarEvolutionGlobal({ plataforma, selo, permitirLocal: true });
  const cripto = criarCripto(chavesDoAmbiente());
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  const s = await subir(null, { db, plataforma, cripto, cofre, evolutionGlobal, simulacaoWhatsapp: false, webhookWhatsappBase: 'http://api.local:3001', permitirEvolutionLocal: true });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  const linha = () => db.prepare('SELECT * FROM whatsapp_conexoes WHERE owner_id = ?').get(dono);
  const webhook = (instancia, segredo, corpo) => fetch(`${s.base}/api/webhook/whatsapp-sistema/${instancia}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(segredo ? { [CABECALHO_WEBHOOK]: segredo } : {}) }, body: JSON.stringify(corpo) });
  const conectarModo = () => admin('PUT', '/api/whatsapp/provedor', { provedor: 'EVOLUTION_SISTEMA' });
  return { evo, db, plataforma, cofre, s, admin, dono, linha, webhook, conectarModo, fechar: async () => { s.fechar(); await evo.fechar(); } };
}

test('O2: conectar cria a instância com a chave GLOBAL; QR, estado e número vêm da Evolution com o token DA INSTÂNCIA', async () => {
  const c = await cenario();
  try {
    const antes = (await c.admin('GET', '/api/whatsapp')).corpo;
    assert.equal(antes.sistema.disponivel, true);
    assert.equal(antes.sistema.instanciaCriada, false);
    assert.equal((await c.conectarModo()).status, 200);

    const r = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.status, 200);
    assert.equal(r.corpo.qr, QR, 'o QR é o que a Evolution gerou');
    assert.equal(r.cabecalhos['cache-control'], 'no-store');

    const criar = c.evo.log.find((l) => l.caminho === '/instance/create');
    assert.equal(criar.apikey, CHAVE_GLOBAL, 'só a criação usa a chave global');
    assert.match(criar.corpo.instanceName, /^g\d+-[a-f0-9]{10}$/, 'nome derivado da conta, sem o nome da empresa');
    assert.equal(criar.corpo.integration, 'WHATSAPP-BAILEYS');
    assert.equal(criar.corpo.webhook.url, `http://api.local:3001/api/webhook/whatsapp-sistema/${criar.corpo.instanceName}`);
    assert.match(criar.corpo.webhook.headers[CABECALHO_WEBHOOK], /^[A-Za-z0-9_-]{43}$/, 'segredo do webhook em cabeçalho');
    const token = criar.corpo.token;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    for (const l of c.evo.log.filter((x) => x.caminho !== '/instance/create')) assert.equal(l.apikey, token, `${l.caminho} usa o token da instância`);

    const l = c.linha();
    assert.equal(l.sistema_estado, 'AGUARDANDO_LEITURA');
    assert.equal(l.estado, 'DESCONECTADO');
    const tudo = JSON.stringify([c.db.prepare('SELECT * FROM whatsapp_conexoes').all(), c.db.prepare('SELECT * FROM cofre_eventos').all()]);
    assert.ok(!tudo.includes(token) && !tudo.includes(criar.corpo.webhook.headers[CABECALHO_WEBHOOK]) && !tudo.includes(CHAVE_GLOBAL), 'nenhum segredo em claro no banco');
    let visto = null;
    await c.cofre.usar(c.dono, TIPO_TOKEN, (t) => { visto = t; });
    assert.equal(visto, token, 'o token da instância está no cofre da empresa');

    // tela: estado honesto, sem endereço/chave/nome de instância
    const tela = (await c.admin('GET', '/api/whatsapp')).corpo;
    assert.equal(tela.sistema.estado, 'AGUARDANDO_LEITURA');
    assert.ok(!JSON.stringify(tela).includes(c.evo.url) && !JSON.stringify(tela).includes(criar.corpo.instanceName));

    // o celular leu o QR: o número conectado é o que a Evolution informa
    c.evo.ler(criar.corpo.instanceName);
    const a = await c.admin('POST', '/api/whatsapp/atualizar', {});
    assert.equal(a.corpo.estado, 'CONECTADO');
    assert.equal(a.corpo.numero, '+5511977776666');
    assert.equal(a.corpo.ligado, false, 'conecta DESLIGADO: ligar é uma decisão separada');
    assert.equal(c.linha().sistema_estado, 'CONECTADO');
    assert.equal(c.evo.log.filter((x) => x.caminho === '/instance/create').length, 1, 'criada uma vez só');

    // sair: logout com o token; a instância continua (dá para parear de novo)
    const d = await c.admin('POST', '/api/whatsapp/desconectar', {});
    assert.equal(d.corpo.estado, 'DESCONECTADO');
    assert.equal(c.linha().sistema_estado, 'DESCONECTADO');
    assert.ok(c.evo.inst.has(criar.corpo.instanceName));
    assert.equal((await c.admin('POST', '/api/whatsapp/parear', {})).corpo.qr, QR);
    assert.equal(c.evo.log.filter((x) => x.caminho === '/instance/create').length, 1, 'parear de novo não cria outra instância');
  } finally { await c.fechar(); }
});

test('O2: a empresa nunca grava, vê ou apaga o token do sistema pelas rotas do cofre', async () => {
  const c = await cenario();
  try {
    await c.conectarModo();
    await c.admin('POST', '/api/whatsapp/parear', {});
    assert.ok(!TIPOS.includes(TIPO_TOKEN));
    const st = await c.admin('GET', '/api/cofre');
    assert.ok(!JSON.stringify(st.corpo).includes(TIPO_TOKEN), 'não aparece no status do cofre');
    assert.equal((await c.admin('PUT', `/api/cofre/${TIPO_TOKEN}`, { segredo: 'outro-token-qualquer-123', senha: '12345678' })).status, 404);
    assert.equal((await c.admin('DELETE', `/api/cofre/${TIPO_TOKEN}`, { senha: '12345678' })).status, 404);
  } finally { await c.fechar(); }
});

test('O2: sem Evolution global configurada o modo não fica disponível e nada é chamado', async () => {
  const c = await cenario({ configurar: false });
  try {
    assert.equal((await c.admin('GET', '/api/whatsapp')).corpo.sistema.disponivel, false);
    const r = await c.conectarModo();
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /ainda não foi configurado/);
    assert.equal(c.evo.log.length, 0);
  } finally { await c.fechar(); }
});

test('O2: chave global recusada, serviço fora e resposta perdida — estados reais e criação idempotente', async () => {
  const c = await cenario();
  try {
    await c.conectarModo();
    // serviço fora: nada inventado, a reserva fica para tentar de novo
    c.evo.cfg.cair = true;
    const fora = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(fora.status, 409);
    assert.match(fora.corpo.erro, /não respondeu/);
    const nome = c.linha().sistema_instancia;
    assert.equal(c.linha().sistema_estado, 'CRIANDO');
    c.evo.cfg.cair = false;

    // a resposta da criação se perde (a instância foi criada lá): o próximo clique reconhece a instância pelo NOSSO token
    c.evo.cfg.create = 'perder-resposta';
    assert.equal((await c.admin('POST', '/api/whatsapp/parear', {})).status, 409);
    const r = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.status, 200);
    assert.equal(r.corpo.qr, QR);
    assert.equal(c.linha().sistema_instancia, nome, 'mesmo nome em todas as tentativas');
    assert.equal(c.evo.inst.size, 1, 'uma instância só');
    // o webhook foi regravado com o segredo NOVO (o hash guardado confere com o que a Evolution vai mandar)
    const segredo = c.evo.inst.get(nome).webhook.headers[CABECALHO_WEBHOOK];
    assert.equal((await c.webhook(nome, segredo, { event: 'connection.update', instance: nome, data: { state: 'connecting' } })).status, 200);
  } finally { await c.fechar(); }

  const d = await cenario();
  try {
    // a Evolution recusa a chave global ao criar: a empresa vê o motivo e o Super ADM vê CREDENCIAL_RECUSADA
    salvarEvolutionGlobal(d.plataforma, { url: d.evo.url, chave: 'chave-global-ERRADA-000000', permitirLocal: true });
    d.plataforma.prepare("UPDATE evolution_global SET estado = 'OK', verificacao_pedida_em = NULL").run();
    await d.conectarModo();
    const r = await d.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /recusou/);
    assert.equal(estadoEvolutionGlobal(d.plataforma).estado, 'CREDENCIAL_RECUSADA');
  } finally { await d.fechar(); }
});

test('O2: webhook só com o segredo no cabeçalho; estado e número reais; outro método ativo não é afetado', async () => {
  const c = await cenario();
  try {
    await c.conectarModo();
    await c.admin('POST', '/api/whatsapp/parear', {});
    const criar = c.evo.log.find((l) => l.caminho === '/instance/create').corpo;
    const nome = criar.instanceName;
    const segredo = criar.webhook.headers[CABECALHO_WEBHOOK];
    const aberto = { event: 'connection.update', instance: nome, data: { state: 'open', wuid: '5511977776666@s.whatsapp.net' } };

    assert.equal((await c.webhook(nome, null, aberto)).status, 404, 'sem segredo');
    assert.equal((await c.webhook(nome, 'A'.repeat(43), aberto)).status, 404, 'segredo errado');
    assert.equal((await c.webhook('g999-0000000000', segredo, aberto)).status, 404, 'outra instância');
    assert.equal((await c.webhook(nome, segredo, { ...aberto, instance: 'g1-ffffffffff' })).status, 200);
    assert.equal(c.linha().estado, 'DESCONECTADO', 'evento que diz ser de outra instância é ignorado');

    assert.equal((await c.webhook(nome, segredo, aberto)).status, 200);
    assert.equal(c.linha().estado, 'CONECTADO');
    assert.equal(c.linha().numero, '+5511977776666');
    assert.equal(c.linha().sistema_estado, 'CONECTADO');

    await c.webhook(nome, segredo, { event: 'connection.update', instance: nome, data: { state: 'close' } });
    assert.equal(c.linha().estado, 'DESCONECTADO');
    assert.ok(c.linha().queda_em, 'queda registrada');

    // QR expirou várias vezes (refused): estado próprio, nada conectado
    await c.webhook(nome, segredo, { event: 'connection.update', instance: nome, data: { state: 'refused' } });
    assert.equal(c.linha().sistema_estado, 'RECUSADO');

    // a empresa troca para outro método: eventos desta instância só mudam o estado DELA
    c.db.prepare("UPDATE whatsapp_conexoes SET provedor = 'EVOLUTION' WHERE owner_id = ?").run(c.dono);
    await c.webhook(nome, segredo, aberto);
    assert.equal(c.linha().estado, 'DESCONECTADO');
    assert.equal(c.linha().sistema_estado, 'CONECTADO');
  } finally { await c.fechar(); }
});

test('O2: recriar apaga a instância lá e aqui; instância apagada por fora vira ERRO (sem inventar conexão)', async () => {
  const c = await cenario();
  try {
    await c.conectarModo();
    await c.admin('POST', '/api/whatsapp/parear', {});
    const nome = c.linha().sistema_instancia;
    // apagada por fora (alguém removeu no painel da Evolution)
    c.evo.inst.delete(nome);
    const a = await c.admin('POST', '/api/whatsapp/atualizar', {});
    assert.equal(a.status, 409);
    assert.match(a.corpo.erro, /Recriar conexão/);
    assert.equal(c.linha().sistema_estado, 'ERRO');

    const r = await c.admin('POST', '/api/whatsapp/sistema/recriar', {});
    assert.equal(r.status, 200);
    assert.equal(r.corpo.sistema.estado, null);
    assert.equal(c.linha().sistema_instancia, null);
    assert.equal(await c.cofre.usar(c.dono, TIPO_TOKEN, () => 'x'), null, 'token revogado');

    const p = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(p.corpo.qr, QR);
    assert.notEqual(c.linha().sistema_instancia, nome, 'instância nova');

    // conectado não deixa recriar
    c.evo.ler(c.linha().sistema_instancia);
    await c.admin('POST', '/api/whatsapp/atualizar', {});
    assert.equal((await c.admin('POST', '/api/whatsapp/sistema/recriar', {})).status, 409);
  } finally { await c.fechar(); }
});

test('O2: QR ainda sendo gerado responde "aguardando" (nunca um QR inventado); dois cliques ao mesmo tempo criam uma instância', async () => {
  const c = await cenario();
  try {
    await c.conectarModo();
    c.evo.cfg.connectSemQr = true;
    const [a, b] = await Promise.all([c.admin('POST', '/api/whatsapp/parear', {}), c.admin('POST', '/api/whatsapp/parear', {})]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.deepEqual(a.corpo, { aguardando: true });
    assert.equal(c.evo.inst.size, 1);
    assert.equal(c.evo.log.filter((x) => x.caminho === '/instance/create').length, 1);
  } finally { await c.fechar(); }
});

test('O2: envio pelo modo do sistema usa o token da instância', async () => {
  const c = await cenario();
  try {
    await c.conectarModo();
    await c.admin('POST', '/api/whatsapp/parear', {});
    const nome = c.linha().sistema_instancia;
    c.evo.ler(nome);
    await c.admin('POST', '/api/whatsapp/atualizar', {});
    const e = (await c.admin('GET', '/api/whatsapp')).corpo;
    await c.admin('POST', '/api/whatsapp/ciencia', { versao: e.risco.versao, hash: e.risco.hash });
    assert.equal((await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).status, 200);
    await c.admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777' });
    const t = await c.admin('POST', '/api/whatsapp/teste', {});
    assert.deepEqual(t.corpo, { ok: true });
    const envio = c.evo.log.find((l) => l.caminho.startsWith('/message/sendText/'));
    assert.equal(envio.caminho, `/message/sendText/${nome}`);
    assert.equal(envio.apikey, c.evo.inst.get(nome).token);
    assert.notEqual(envio.apikey, CHAVE_GLOBAL);
  } finally { await c.fechar(); }
});

test('O2: nome já usado por OUTRA instância (que não aceita o nosso token) não é adotado', async () => {
  const c = await cenario();
  try {
    await c.conectarModo();
    c.evo.cfg.create = 'nome-de-outro';
    const r = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /HTTP 400/);
    assert.equal(c.linha().sistema_estado, 'CRIANDO', 'continua para tentar de novo; nunca vira "criada"');
    assert.ok(!c.evo.log.some((l) => l.caminho.startsWith('/webhook/set/')), 'não regrava webhook de instância alheia');
  } finally { await c.fechar(); }
});
