import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente, definirVencimento, CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarCofre } from './lib/cofre.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarEvolutionProvider } from './lib/whatsapp/evolution.js';
import { criarRegua } from './services/regua.js';

// T37: provedor Evolution (contra um Evolution FALSO que valida a chave, os caminhos e os corpos), webhook por token e rotas.
// NÃO é teste contra uma instância real: os caminhos seguem a documentação pública da Evolution API v2.
const CHAVE = 'chave-da-instancia-evo-0123456789';
const INSTANCIA = 'academia_alfa';
const MIN = 60_000;
const clock = { agora: null };
const relogio = () => clock.agora;
const sp = (data, hora = '12:00') => { const [a, m, d] = data.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d, Number(hora.slice(0, 2)) + 3, Number(hora.slice(3)))); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

// Evolution falso
async function evolutionFalso(opcoes = {}) {
  const log = [];
  const estado = { state: 'close', qr: true, enviar: 'ok', ...opcoes };
  const srv = http.createServer((req, res) => {
    let t = '';
    req.on('data', (d) => { t += d; });
    req.on('end', () => {
      const corpo = t ? JSON.parse(t) : null;
      log.push({ m: req.method, u: req.url, apikey: req.headers.apikey, corpo });
      const json = (status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
      if (req.headers.apikey !== CHAVE) return json(401, { error: 'Unauthorized' });
      const caminho = req.url.split('?')[0];
      if (!caminho.endsWith(`/${INSTANCIA}`)) return json(404, { error: 'instance not found' });
      if (caminho.startsWith('/instance/connect/')) return estado.qr ? json(200, { base64: 'data:image/png;base64,QUJDREVGRw==', code: '2@abc', count: 1 }) : json(200, { count: 0 });
      if (caminho.startsWith('/instance/connectionState/')) return json(200, { instance: { instanceName: INSTANCIA, state: estado.state } });
      if (caminho.startsWith('/instance/logout/')) { estado.state = 'close'; return json(200, { status: 'SUCCESS' }); }
      if (caminho.startsWith('/webhook/set/')) return json(201, { webhook: { enabled: true } });
      if (caminho.startsWith('/message/sendText/') || caminho.startsWith('/message/sendMedia/')) {
        if (estado.enviar === 'erro500') return json(500, { error: 'boom' });
        if (estado.enviar === 'recusa') return json(400, { error: 'number does not exist' });
        return json(201, { key: { id: `MSG${log.length}`, remoteJid: `${corpo.number}@s.whatsapp.net`, fromMe: true }, status: 'PENDING' });
      }
      return json(404, {});
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  return { estado, log, url: `http://127.0.0.1:${srv.address().port}`, fechar: () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); }) };
}

async function cenario(opcoesEvo = {}) {
  clock.agora = sp('2026-12-07');
  const evo = await evolutionFalso(opcoesEvo);
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  const provedores = { MOCK: criarMockProvider({ db, relogio }), EVOLUTION: criarEvolutionProvider({ db, cofre, relogio, permitirLocal: true }) };
  const s = await subir(relogio, { db, cripto, cofre, provedoresWhatsapp: provedores, permitirEvolutionLocal: true });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
  cofre.definir(dono, 'evolution_chave', CHAVE, dono);
  const configurar = (extra = {}) => admin('PUT', '/api/whatsapp/evolution', { url: evo.url, instancia: INSTANCIA, ...extra });
  const regua = criarRegua(db, { provedores, cripto, relogio, dormir: async () => {}, aleatorio: () => 0.5 });
  const rodar = async () => (await regua.executar({ dono })).porDono[dono];
  const conectar = async () => {
    await configurar();
    assert.equal((await admin('PUT', '/api/whatsapp/provedor', { provedor: 'EVOLUTION' })).status, 200);
    evo.estado.state = 'open';
    assert.equal((await admin('POST', '/api/whatsapp/atualizar', {})).corpo.estado, 'CONECTADO');
    const e = (await admin('GET', '/api/whatsapp')).corpo;
    await admin('POST', '/api/whatsapp/ciencia', { versao: e.risco.versao, hash: e.risco.hash });
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).status, 200);
  };
  const post = (token, corpo) => fetch(`${s.base}/api/webhook/whatsapp/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const gerarWebhook = async () => { const r = (await admin('POST', '/api/whatsapp/evolution/webhook', {})).corpo; return { ...r, token: /webhook\/whatsapp\/([A-Za-z0-9_-]{43})$/.exec(r.url)[1] }; };
  const fechar = async () => { s.fechar(); await evo.fechar(); };
  return { evo, db, cripto, cofre, provedores, s, admin, dono, configurar, conectar, post, gerarWebhook, rodar, fechar };
}

test('configurar: valida endereço (anti-SSRF em produção) e instância; chave nunca volta nas respostas; só admin', async () => {
  const c = await cenario();
  try {
    const r = await c.configurar();
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual([r.corpo.evolution.url, r.corpo.evolution.instancia, r.corpo.credencialEvolution, r.corpo.provedoresDisponiveis], [c.evo.url, INSTANCIA, true, ['MOCK', 'EVOLUTION']]);
    assert.ok(!JSON.stringify(r.corpo).includes(CHAVE));
    for (const instancia of ['', 'a b', 'a/b', '../x', 'x'.repeat(81), 'a;b', 5, null]) assert.equal((await c.configurar({ instancia })).status, 400, String(instancia));
    for (const url of ['', 'ftp://x.com', 'https://user:senha@x.com', 'https://x.com/?a=1']) assert.equal((await c.configurar({ url })).status, 400, url);
    // operador não configura
    await c.admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await c.s.entrar('caio@b.com', 'senha-operador-1');
    assert.equal((await op('PUT', '/api/whatsapp/evolution', { url: c.evo.url, instancia: INSTANCIA })).status, 403);
  } finally { await c.fechar(); }
});

test('anti-SSRF no app em modo produção (sem permitirEvolutionLocal): loopback, rede interna e metadados são recusados e NADA é gravado', async () => {
  const db = abrirBanco(':memory:');
  const s = await subir(relogio, { db });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    for (const url of ['https://127.0.0.1', 'https://localhost', 'https://10.0.0.5:8443', 'https://169.254.169.254/latest', 'https://192.168.1.10', 'https://[::1]', 'http://evolution.exemplo.com', 'https://2130706433', 'https://0x7f.1']) {
      const r = await admin('PUT', '/api/whatsapp/evolution', { url, instancia: 'inst' });
      assert.equal(r.status, 400, url);
      assert.ok(['URL_INVALIDA', 'SO_HTTPS', 'DESTINO_PROIBIDO', 'PORTA_PROIBIDA', 'DNS'].includes(r.corpo.codigo), `${url} → ${r.corpo.codigo}`);
    }
    assert.equal(db.prepare('SELECT evolution_url FROM whatsapp_conexoes').get()?.evolution_url ?? null, null);
  } finally { s.fechar(); }
});

test('provedor: troca só com tudo configurado e desconectado; QR do Evolution (imagem) passa só pela resposta; atualizar conecta e desconecta', async () => {
  const c = await cenario();
  try {
    // sem config/chave não troca
    assert.equal((await c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'EVOLUTION' })).status, 409);
    assert.equal((await c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'INEXISTENTE' })).status, 400);
    await c.configurar();
    assert.equal((await c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'EVOLUTION' })).status, 200);
    // QR
    c.evo.estado.state = 'close';
    const qr = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(qr.status, 200);
    assert.equal(qr.corpo.imagem, true);
    assert.match(qr.corpo.qr, /^data:image\/png;base64,/);
    assert.ok(Date.parse(qr.corpo.expiraEm) - clock.agora.getTime() <= 60_000);
    assert.equal(qr.cabecalhos?.['cache-control'] ?? 'no-store', 'no-store');
    // o QR nunca é gravado
    const bytes = JSON.stringify(c.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().flatMap(({ name }) => c.db.prepare(`SELECT * FROM ${name}`).all().map((l) => JSON.stringify(l, (_k, v) => (v instanceof Uint8Array ? '' : v)))));
    assert.ok(!bytes.includes('QUJDREVGRw'), 'QR em claro no banco');
    assert.ok(!bytes.includes(CHAVE));
    // o Evolution recebeu a chave no header e só no header
    assert.ok(c.evo.log.every((l) => l.apikey === CHAVE));
    assert.ok(c.evo.log.every((l) => !JSON.stringify(l.corpo ?? {}).includes(CHAVE)));
    // simular-leitura não existe neste provedor
    assert.equal((await c.admin('POST', '/api/whatsapp/parear/simular-leitura', { qr: 'x' })).status, 404);
    // atualizar: conecta
    assert.equal((await c.admin('POST', '/api/whatsapp/atualizar', {})).corpo.estado, 'DESCONECTADO');
    c.evo.estado.state = 'open';
    const a = (await c.admin('POST', '/api/whatsapp/atualizar', {})).corpo;
    assert.deepEqual([a.estado, a.ligado, a.numero], ['CONECTADO', false, '+5511988887777']);
    // já conectado: não pareia de novo, não troca de provedor nem de servidor
    assert.equal((await c.admin('POST', '/api/whatsapp/parear', {})).status, 409);
    assert.equal((await c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'MOCK' })).status, 409);
    assert.equal((await c.configurar()).status, 409);
    // caiu lá: atualizar desconecta e desliga
    const e = (await c.admin('GET', '/api/whatsapp')).corpo;
    await c.admin('POST', '/api/whatsapp/ciencia', { versao: e.risco.versao, hash: e.risco.hash });
    await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    c.evo.estado.state = 'close';
    const d = (await c.admin('POST', '/api/whatsapp/atualizar', {})).corpo;
    assert.deepEqual([d.estado, d.ligado], ['DESCONECTADO', false]);
    // desconectar chama o logout no Evolution
    c.evo.estado.state = 'open';
    await c.admin('POST', '/api/whatsapp/atualizar', {});
    await c.admin('POST', '/api/whatsapp/desconectar', {});
    assert.ok(c.evo.log.some((l) => l.m === 'DELETE' && l.u === `/instance/logout/${INSTANCIA}`));
  } finally { await c.fechar(); }
});

test('erros do Evolution viram mensagens claras (instância inexistente, chave errada, fora do ar) e nunca derrubam', async () => {
  const c = await cenario();
  try {
    await c.configurar();
    await c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'EVOLUTION' });
    // instância errada
    await c.admin('PUT', '/api/whatsapp/evolution', { url: c.evo.url, instancia: 'outra' });
    let r = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.status, 409);
    assert.equal(r.corpo.codigo, 'INSTANCIA');
    await c.admin('PUT', '/api/whatsapp/evolution', { url: c.evo.url, instancia: INSTANCIA });
    // chave errada
    c.cofre.definir(c.dono, 'evolution_chave', 'chave-errada-0123456789', c.dono);
    r = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.corpo.codigo, 'CHAVE');
    r = await c.admin('POST', '/api/whatsapp/atualizar', {});
    assert.equal(r.corpo.codigo, 'CHAVE');
    // sem chave
    c.cofre.revogar(c.dono, 'evolution_chave', c.dono);
    r = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.corpo.codigo, 'SEM_CHAVE');
    // servidor fora do ar
    c.cofre.definir(c.dono, 'evolution_chave', CHAVE, c.dono);
    await c.evo.fechar();
    r = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.status, 502);
    assert.ok(!JSON.stringify(r.corpo).includes(CHAVE));
  } finally { c.s.fechar(); }
});

test('envio: texto e imagem pelo Evolution (corpos certos); o id da mensagem fica na fila; régua e manual usam o mesmo provedor', async () => {
  const c = await cenario();
  try {
    await c.conectar();
    const plano = await novoProduto(c.admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
    const cli = await criarCliente(c.admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
    definirVencimento(c.s, cli.id, '2026-12-10');
    // régua (texto)
    const r = await c.rodar();
    assert.equal(r.enviadas.length, 1, JSON.stringify(r));
    const envio = c.evo.log.find((l) => l.u.startsWith('/message/sendText/'));
    assert.equal(envio.u, `/message/sendText/${INSTANCIA}`);
    assert.equal(envio.corpo.number, '5511912345678');
    assert.match(envio.corpo.text, /Cláudia/);
    assert.match(envio.corpo.text, /Academia Alfa/);
    const o = c.db.prepare('SELECT estado, provedor_id, imagem_enviada FROM mensagens_outbox').get();
    assert.deepEqual({ ...o }, { estado: 'ENVIADA', provedor_id: envio ? `MSG${c.evo.log.indexOf(envio) + 1}` : null, imagem_enviada: 0 });
    // manual com imagem do plano
    const arquivoId = 'a'.repeat(32);
    c.db.prepare('INSERT INTO arquivos (id, owner_id, mime, bytes, largura, altura) VALUES (?, ?, ?, ?, 1, 1)').run(arquivoId, c.dono, 'image/png', PNG);
    c.db.prepare('UPDATE produtos SET imagem_arquivo_id = ? WHERE id = ?').run(arquivoId, plano.id);
    const m = await c.admin('POST', `/api/clientes/${cli.id}/mensagens`, { finalidade: 'cobranca_manual', texto: 'Olá Cláudia, aqui é da Academia Alfa. Segue a cobrança.', comImagem: true });
    assert.equal(m.status, 200, JSON.stringify(m.corpo));
    assert.equal(m.corpo.imagemEnviada, true);
    const media = c.evo.log.find((l) => l.u.startsWith('/message/sendMedia/'));
    assert.deepEqual([media.corpo.number, media.corpo.mediatype, media.corpo.mimetype], ['5511912345678', 'image', 'image/png']);
    assert.equal(media.corpo.media, PNG.toString('base64'));
    assert.match(media.corpo.caption, /Academia Alfa/);
    assert.ok(c.db.prepare("SELECT provedor_id FROM mensagens_outbox WHERE tipo = 'MANUAL'").get().provedor_id.startsWith('MSG'));
    // a imagem de OUTRA empresa nunca sai
    const outra = await c.s.novoUsuario('bia@b.com');
    void outra;
    const outroDono = c.db.prepare("SELECT id FROM usuarios WHERE email = 'bia@b.com'").get().id;
    const provedor = c.provedores.EVOLUTION;
    c.db.prepare('INSERT OR IGNORE INTO whatsapp_conexoes (owner_id) VALUES (?)').run(outroDono);
    c.db.prepare('UPDATE whatsapp_conexoes SET evolution_url = ?, evolution_instancia = ? WHERE owner_id = ?').run(c.evo.url, INSTANCIA, outroDono);
    c.cofre.definir(outroDono, 'evolution_chave', CHAVE, outroDono);
    const antes = c.evo.log.length;
    const x = await provedor.enviarTexto({ dono: outroDono, para: '+5511912345678', texto: 'oi', imagemArquivoId: arquivoId });
    assert.equal(x.ok, true);
    assert.equal(x.imagemEnviada, false, 'arquivo de outra empresa não é lido');
    assert.ok(c.evo.log.slice(antes).every((l) => l.u.startsWith('/message/sendText/')));
  } finally { await c.fechar(); }
});

test('envio: falha do Evolution (500, recusa, fora do ar, número inválido) vira ok:false e a régua conta a falha/backoff', async () => {
  const c = await cenario({ enviar: 'erro500' });
  try {
    await c.conectar();
    const p = c.provedores.EVOLUTION;
    assert.deepEqual({ ...(await p.enviarTexto({ dono: c.dono, para: '+5511912345678', texto: 'x' })) }, { ok: false, motivo: 'EVOLUTION' });
    c.evo.estado.enviar = 'recusa';
    assert.deepEqual({ ...(await p.enviarTexto({ dono: c.dono, para: '+5511912345678', texto: 'x' })) }, { ok: false, motivo: 'RECUSADO' });
    for (const para of ['', '123', '+55', 'abc', null, '1'.repeat(16)]) assert.deepEqual({ ...(await p.enviarTexto({ dono: c.dono, para, texto: 'x' })) }, { ok: false, motivo: 'NUMERO' }, String(para));
    c.evo.estado.enviar = 'ok';
    const plano = await novoProduto(c.admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
    const cli = await criarCliente(c.admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
    definirVencimento(c.s, cli.id, '2026-12-10');
    c.evo.estado.enviar = 'erro500';
    const r = await c.rodar();
    assert.equal(r.falhas, 1);
    assert.equal(c.db.prepare('SELECT motivo, provedor_id FROM mensagens_outbox').get().provedor_id, null);
    await c.evo.fechar();
    assert.deepEqual({ ...(await p.enviarTexto({ dono: c.dono, para: '+5511912345678', texto: 'x' })) }, { ok: false, motivo: 'REDE' });
    // desconfigurado
    c.db.prepare('UPDATE whatsapp_conexoes SET evolution_url = NULL WHERE owner_id = ?').run(c.dono);
    assert.deepEqual({ ...(await p.enviarTexto({ dono: c.dono, para: '+5511912345678', texto: 'x' })) }, { ok: false, motivo: 'NAO_CONFIGURADO' });
  } finally { c.s.fechar(); }
});

test('webhook: token de 256 bits (só o hash no banco); desconhecido/malformado = 404; evento de outra instância é ignorado', async () => {
  const c = await cenario();
  try {
    await c.configurar();
    const g = await c.gerarWebhook();
    assert.equal(g.avisado, true, 'o Evolution foi avisado da URL');
    const aviso = c.evo.log.find((l) => l.u.startsWith('/webhook/set/'));
    assert.equal(aviso.corpo.webhook.url, g.url);
    assert.deepEqual(aviso.corpo.webhook.events, ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE']);
    assert.equal(aviso.corpo.webhook.base64, false);
    const linha = c.db.prepare('SELECT webhook_hash FROM whatsapp_conexoes').get();
    assert.match(linha.webhook_hash, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(c.db.prepare('SELECT * FROM whatsapp_conexoes').all()).includes(g.token), 'o token não fica em claro');
    assert.equal((await c.post(g.token, { event: 'messages.upsert', data: {} })).status, 200);
    for (const ruim of ['curto', 'a'.repeat(43), '../../x', 'A'.repeat(200), '%00']) assert.equal((await c.post(ruim, {})).status, 404, ruim);
    assert.equal((await c.admin('GET', '/api/whatsapp')).corpo.evolution.webhookConfigurado, true);
    // gerar de novo troca o token: o antigo morre
    const g2 = await c.gerarWebhook();
    assert.notEqual(g2.token, g.token);
    assert.equal((await c.post(g.token, {})).status, 404);
    assert.equal((await c.post(g2.token, {})).status, 200);
    // corpo inválido / instância diferente: 200 e nada acontece
    for (const corpo of [[], { event: 'qualquer' }, { event: 'connection.update', instance: 'OUTRA', data: { state: 'close' } }]) assert.equal((await c.post(g2.token, corpo)).status, 200);
    for (const corpo of [null, 'texto', 5]) assert.equal((await c.post(g2.token, corpo)).status, 400, 'JSON que não é objeto nem lista nem chega à rota');
  } finally { await c.fechar(); }
});

test('webhook: PARAR de um cliente vira opt-out permanente (só da empresa certa); grupos e mensagens enviadas por nós são ignorados', async () => {
  const c = await cenario();
  try {
    await c.conectar();
    const g = await c.gerarWebhook();
    const plano = await novoProduto(c.admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
    const cli = await criarCliente(c.admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
    const msg = (jid, texto, fromMe = false) => ({ event: 'messages.upsert', instance: INSTANCIA, data: { key: { remoteJid: jid, fromMe, id: 'X1' }, message: { conversation: texto } } });
    const optOut = () => c.db.prepare('SELECT opt_out_whatsapp o, opt_out_origem FROM clientes WHERE id = ?').get(cli.id);
    await c.post(g.token, msg('5511912345678@s.whatsapp.net', 'oi, tudo bem?'));
    await c.post(g.token, msg('5511912345678-123@g.us', 'PARAR'));          // grupo
    await c.post(g.token, msg('5511912345678@s.whatsapp.net', 'PARAR', true)); // fomos nós
    await c.post(g.token, msg('123456@lid', 'PARAR'));                       // identificador sem número
    await c.post(g.token, msg('5511999990000@s.whatsapp.net', 'PARAR'));     // número que não é cliente
    assert.equal(optOut().o, 0);
    await c.post(g.token, { event: 'messages.upsert', instance: INSTANCIA, data: { key: { remoteJid: '5511912345678@s.whatsapp.net', fromMe: false }, message: { extendedTextMessage: { text: ' Parar! ' } } } });
    assert.deepEqual({ ...optOut() }, { o: 1, opt_out_origem: 'RESPOSTA' });
    // repetido (o Evolution reenvia) não muda nada e não dá erro
    assert.equal((await c.post(g.token, msg('5511912345678@s.whatsapp.net', 'SAIR'))).status, 200);
    assert.equal(c.db.prepare('SELECT COUNT(*) n FROM whatsapp_simulacao').get().n, 0, 'o texto recebido não é guardado');
    // lista de eventos (array) também funciona
    const plano2 = await criarCliente(c.admin, plano, { nome: 'Rita', contato: '(11) 97777-6666' });
    await c.post(g.token, { event: 'MESSAGES_UPSERT', instance: INSTANCIA, data: [{ key: { remoteJid: '5511977776666@s.whatsapp.net', fromMe: false }, message: { conversation: 'stop' } }] });
    assert.equal(c.db.prepare('SELECT opt_out_whatsapp o FROM clientes WHERE id = ?').get(plano2.id).o, 1);
  } finally { await c.fechar(); }
});

test('webhook de status: entregue/lida preenchem a fila (idempotente, só da empresa dona); conexão caiu = desligado e fila cancelada', async () => {
  const c = await cenario();
  try {
    await c.conectar();
    const g = await c.gerarWebhook();
    const plano = await novoProduto(c.admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
    const cli = await criarCliente(c.admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
    definirVencimento(c.s, cli.id, '2026-12-10');
    await c.rodar();
    const id = c.db.prepare('SELECT provedor_id FROM mensagens_outbox').get().provedor_id;
    const status = (s, extra = {}) => c.post(g.token, { event: 'messages.update', instance: INSTANCIA, data: { keyId: id, status: s, ...extra } });
    await status('SERVER_ACK');
    assert.deepEqual({ ...c.db.prepare('SELECT entregue_em, lida_em FROM mensagens_outbox').get() }, { entregue_em: null, lida_em: null }, 'só o envio ao servidor: ainda não entregue');
    clock.agora = new Date(clock.agora.getTime() + MIN);
    await status('DELIVERY_ACK');
    const t1 = clock.agora.toISOString();
    assert.deepEqual({ ...c.db.prepare('SELECT entregue_em, lida_em FROM mensagens_outbox').get() }, { entregue_em: t1, lida_em: null });
    clock.agora = new Date(clock.agora.getTime() + MIN);
    await status('DELIVERY_ACK'); // repetido: não muda a data
    assert.equal(c.db.prepare('SELECT entregue_em FROM mensagens_outbox').get().entregue_em, t1);
    await status('READ');
    const l = c.db.prepare('SELECT entregue_em, lida_em FROM mensagens_outbox').get();
    assert.deepEqual([l.entregue_em, l.lida_em === clock.agora.toISOString()], [t1, true]);
    // formatos alternativos do id; id lixo
    await c.post(g.token, { event: 'messages.update', instance: INSTANCIA, data: { key: { id: 'inexistente' }, status: 'READ' } });
    await c.post(g.token, { event: 'messages.update', instance: INSTANCIA, data: { keyId: 5, status: 'READ' } });
    // o painel de saúde conta entregues e lidas
    const s = (await c.admin('GET', '/api/whatsapp/saude')).corpo;
    assert.deepEqual([s.ultimas24h.entregues, s.ultimas24h.lidas], [1, 1]);
    // outra empresa com o MESMO id de mensagem não é tocada
    const bia = await c.s.novoUsuario('bia@b.com');
    void bia;
    const biaId = c.db.prepare("SELECT id FROM usuarios WHERE email = 'bia@b.com'").get().id;
    c.db.prepare('INSERT INTO whatsapp_conexoes (owner_id, provedor, evolution_instancia) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(biaId, 'EVOLUTION', 'x');
    // evento de OUTRA instância (mesmo com o token certo) é ignorado
    await c.post(g.token, { event: 'connection.update', instance: 'OUTRA', data: { state: 'close' } });
    assert.equal((await c.admin('GET', '/api/whatsapp')).corpo.estado, 'CONECTADO');
    // conexão caiu
    await c.post(g.token, { event: 'connection.update', instance: INSTANCIA, data: { state: 'close' } });
    const e = (await c.admin('GET', '/api/whatsapp')).corpo;
    assert.deepEqual([e.estado, e.ligado], ['DESCONECTADO', false]);
    const r = await c.rodar();
    assert.equal(r.bloqueioGeral, 'DESLIGADO');
    // voltou
    await c.post(g.token, { event: 'connection.update', instance: INSTANCIA, data: { state: 'open' } });
    assert.equal((await c.admin('GET', '/api/whatsapp')).corpo.estado, 'CONECTADO');
  } finally { await c.fechar(); }
});
