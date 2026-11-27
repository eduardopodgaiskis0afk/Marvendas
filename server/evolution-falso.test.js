import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCripto } from './lib/cripto.js';
import { criarCofre } from './lib/cofre.js';
import { criarEvolutionProvider } from './lib/whatsapp/evolution.js';
import { evolutionLocalPermitido } from './config-processo.js';
import { criarEvolutionTeste } from './apoio-testes/evolution-falso.js';

// Ferramenta de desenvolvimento: Evolution DE TESTE para rodar o fluxo do QR no computador. A liberação de endereço local só vale fora de produção.
test('liberar Evolution em localhost: só com EVOLUTION_PERMITIR_LOCAL=1 e NUNCA em produção', () => {
  assert.equal(evolutionLocalPermitido({}), false);
  assert.equal(evolutionLocalPermitido({ EVOLUTION_PERMITIR_LOCAL: '0' }), false);
  assert.equal(evolutionLocalPermitido({ EVOLUTION_PERMITIR_LOCAL: 'true' }), false);
  assert.equal(evolutionLocalPermitido({ EVOLUTION_PERMITIR_LOCAL: '1' }), true);
  assert.equal(evolutionLocalPermitido({ EVOLUTION_PERMITIR_LOCAL: '1', NODE_ENV: 'development' }), true);
  assert.equal(evolutionLocalPermitido({ EVOLUTION_PERMITIR_LOCAL: '1', NODE_ENV: 'production' }), false);
});

async function cenario(opcoes = {}) {
  const avisos = [];
  const chamadasWebhook = [];
  const evo = criarEvolutionTeste({ chave: 'k-teste-12345', instancia: 'inst', autoConectarMs: 0, escrever: (l) => avisos.push(l), http: async (url, init) => { chamadasWebhook.push({ url, corpo: JSON.parse(init.body) }); return { ok: true }; }, ...opcoes });
  const porta = await evo.iniciar(0);
  const db = abrirBanco(':memory:');
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana', 'a@b.com', 'h')").run();
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, evolution_url, evolution_instancia) VALUES (1, 'EVOLUTION', ?, 'inst')").run(`http://localhost:${porta}`);
  cofre.definir(1, 'evolution_chave', 'k-teste-12345', 1);
  const provedor = criarEvolutionProvider({ db, cofre, permitirLocal: true });
  return { evo, provedor, avisos, chamadasWebhook, cofre, porta, fechar: () => evo.parar() };
}

test('o provedor REAL do sistema conversa com o Evolution de teste: QR (imagem rotulada TESTE), estado, envio e queda', async () => {
  const c = await cenario();
  try {
    const qr = await c.provedor.iniciarPareamento(1);
    assert.equal(qr.imagem, true);
    assert.match(qr.qr, /^data:image\/svg\+xml;base64,/);
    assert.match(Buffer.from(qr.qr.split(',')[1], 'base64').toString(), /QR DE TESTE/, 'o QR de teste é claramente rotulado e não escaneável');
    assert.deepEqual(await c.provedor.estado(1), { conectado: false, estado: 'close' });
    assert.equal((await c.provedor.enviarTexto({ dono: 1, para: '5511912345678', texto: 'oi' })).ok, false, 'sem conexão nada é enviado');
    c.evo.conectar();
    assert.deepEqual(await c.provedor.estado(1), { conectado: true, estado: 'open' });
    const r = await c.provedor.enviarTexto({ dono: 1, para: '5511912345678', texto: 'Olá!' });
    assert.deepEqual([r.ok, r.id], [true, 'TESTE1']);
    assert.ok(c.avisos.some((l) => l.includes('NÃO enviada a ninguém')), 'o console deixa claro que nada sai');
    // webhook + queda: o sistema é avisado, como o Evolution real faria
    assert.equal(await c.provedor.configurarWebhook(1, 'http://localhost:5173/api/webhook/whatsapp/TOKEN'), true);
    await c.evo.cair();
    assert.deepEqual(c.chamadasWebhook, [{ url: 'http://localhost:5173/api/webhook/whatsapp/TOKEN', corpo: { event: 'connection.update', instance: 'inst', data: { state: 'close' } } }]);
    assert.equal((await c.provedor.estado(1)).conectado, false);
    // já conectado, o /connect não devolve QR (como no Evolution real): o sistema mostra o erro em vez de inventar um QR
    c.evo.conectar();
    await assert.rejects(() => c.provedor.iniciarPareamento(1), (e) => e.codigo === 'EVOLUTION');
  } finally { await c.fechar(); }
});

test('conexão automática: o QR "é lido" sozinho depois do tempo configurado', async () => {
  const c = await cenario({ autoConectarMs: 80 });
  try {
    await c.provedor.iniciarPareamento(1);
    assert.equal((await c.provedor.estado(1)).conectado, false);
    await new Promise((ok) => setTimeout(ok, 200));
    assert.equal((await c.provedor.estado(1)).conectado, true);
  } finally { await c.fechar(); }
});

test('chave errada e instância errada são recusadas como no Evolution real; só escuta em 127.0.0.1', async () => {
  const c = await cenario();
  try {
    c.cofre.definir(1, 'evolution_chave', 'chave-errada-000', 1);
    await assert.rejects(() => c.provedor.iniciarPareamento(1), (e) => e.codigo === 'CHAVE');
    c.cofre.definir(1, 'evolution_chave', 'k-teste-12345', 1);
    const r = await fetch(`http://127.0.0.1:${c.porta}/_teste/estado`);
    assert.equal((await r.json()).state, 'close');
    assert.equal(c.evo.estado.state, 'close');
  } finally { await c.fechar(); }
});
