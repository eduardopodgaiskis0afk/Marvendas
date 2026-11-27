import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir, CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarCofre } from './lib/cofre.js';
import { criarLogger } from './lib/logger.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarMetaProvider } from './lib/whatsapp/meta.js';

// W7: auditoria de segredos do WhatsApp. Token da Meta, segredo do aplicativo, chave do Evolution, token do webhook e QR NUNCA aparecem:
// em respostas da API, no banco (nenhuma coluna de nenhuma tabela, em claro) nem nos logs.
const SEGREDOS = {
  token: 'EAAGsecreto-token-da-meta-0123456789ABCDEF',
  segredoApp: 'segredo-do-aplicativo-meta-FEDCBA9876543210',
  chaveEvolution: 'chave-evolution-super-secreta-0123456789',
};
const AGORA = new Date('2026-12-07T15:00:00Z');

test('segredos do WhatsApp não vazam: respostas, banco inteiro e logs', async () => {
  const linhas = [];
  const logger = criarLogger({ escrever: (l) => linhas.push(l), nivel: 'debug' });
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  const provedores = { MOCK: criarMockProvider({ db, relogio: () => AGORA }), META_CLOUD: criarMetaProvider({ db, cofre }) };
  const s = await subir(() => AGORA, { db, cripto, cofre, logger, provedoresWhatsapp: provedores });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
    const respostas = [];
    const chamar = async (m, u, b) => { const r = await admin(m, u, b); respostas.push(r.texto); return r; };

    // grava os três segredos pelo caminho real (cofre, com a senha) e usa as telas/rotas que os tocam
    assert.equal((await chamar('PUT', '/api/cofre/meta_token', { segredo: SEGREDOS.token, senhaAtual: '12345678' })).status, 200);
    assert.equal((await chamar('PUT', '/api/cofre/meta_segredo_app', { segredo: SEGREDOS.segredoApp, senhaAtual: '12345678' })).status, 200);
    assert.equal((await chamar('PUT', '/api/cofre/evolution_chave', { segredo: SEGREDOS.chaveEvolution, senhaAtual: '12345678' })).status, 200);
    await chamar('PUT', '/api/whatsapp/meta', { phoneNumberId: '109876543210987', wabaId: '209876543210987' });
    const w = (await chamar('POST', '/api/whatsapp/meta/webhook', {})).corpo; // a URL e o token aparecem UMA vez, nesta resposta
    const tokenWebhook = w.tokenVerificacao;
    assert.ok(tokenWebhook);
    await chamar('POST', '/api/whatsapp/meta/validar', {}); // falha de rede (não há Meta): o erro não pode carregar o token
    await chamar('POST', '/api/whatsapp/meta/teste', {});
    await chamar('POST', '/api/whatsapp/atualizar', {});
    await chamar('PUT', '/api/whatsapp/provedor', { provedor: 'META_CLOUD' });
    // leituras repetidas depois de gravar: nenhuma devolve segredo nem o token do webhook
    const depois = [];
    for (const u of ['/api/whatsapp', '/api/config', '/api/cofre', '/api/whatsapp/saude', '/api/automacao']) depois.push((await admin('GET', u)).texto);
    for (const t of depois) for (const [nome, v] of [...Object.entries(SEGREDOS), ['tokenWebhook', tokenWebhook]]) assert.ok(!t.includes(v), `${nome} apareceu numa leitura`);

    // respostas das ações: só o token do webhook pode aparecer, e SÓ na resposta que o gera
    for (const t of respostas) for (const [nome, v] of Object.entries(SEGREDOS)) assert.ok(!t.includes(v), `${nome} apareceu numa resposta`);

    // banco inteiro, em claro e em base64 do texto cifrado não decifrado: nenhum segredo (nem o token do webhook, só o hash)
    const tabelas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((x) => x.name);
    const dump = tabelas.map((n) => JSON.stringify(db.prepare(`SELECT * FROM "${n}"`).all(), (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v))).join('\n');
    for (const [nome, v] of [...Object.entries(SEGREDOS), ['tokenWebhook', tokenWebhook]]) assert.ok(!dump.includes(v), `${nome} está em claro no banco`);
    assert.ok(dump.includes('Academia Alfa') && dump.includes('109876543210987'), 'controle: a busca enxerga o conteúdo do banco');
    assert.ok(db.prepare('SELECT segredo_cifrado c FROM cofre_credenciais WHERE owner_id = ? AND tipo = ?').get(dono, 'meta_token').c.length > 20, 'o cofre guarda o segredo cifrado');

    // logs: nada de segredo, token de webhook, nem texto de mensagem
    const logs = linhas.join('\n');
    assert.ok(respostas.length >= 8 && depois.every((t) => t.length > 10), 'controle: as chamadas devolveram conteúdo');
    for (const [nome, v] of [...Object.entries(SEGREDOS), ['tokenWebhook', tokenWebhook]]) assert.ok(!logs.includes(v), `${nome} apareceu nos logs`);
    assert.ok(!logs.includes('Bearer '), 'cabeçalho de autorização nos logs');
  } finally { s.fechar(); }
});

test('o erro da Meta devolvido pelo provedor nunca carrega o token (nem a resposta crua da Meta)', async () => {
  const db = abrirBanco(':memory:');
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana', 'a@b.com', 'h')").run();
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, meta_phone_number_id) VALUES (1, 'META_CLOUD', '109876543210987')").run();
  cofre.definir(1, 'meta_token', SEGREDOS.token, 1);
  // http que "ecoa" o cabeçalho dentro do corpo do erro, como um servidor mal-comportado poderia fazer
  const eco = async ({ cabecalhos }) => ({ status: 400, json: { error: { code: 100, message: `eco: ${cabecalhos.Authorization}` } } });
  const p = criarMetaProvider({ db, cofre, http: eco });
  const todos = [await p.validarConexao(1), await p.enviarTexto({ dono: 1, para: '5511912345678', texto: 'x' }), await p.enviarModeloTeste({ dono: 1, para: '5511912345678' })];
  for (const r of todos) assert.ok(!JSON.stringify(r).includes(SEGREDOS.token), JSON.stringify(r));
});
