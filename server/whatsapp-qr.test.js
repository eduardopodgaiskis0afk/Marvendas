import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir } from './test-utils.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { RISCO_TEXTO, RISCO_VERSAO, RISCO_HASH } from './lib/whatsapp/risco.js';
import { processarEventoEvolution } from './lib/whatsapp/webhook.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';

// W6: aviso de risco do QR (texto 7.4) e registro de QUEDA da conexão, para a tela dizer "Seu WhatsApp foi desconectado"
// só quando de fato caiu (nunca na primeira conexão nem quando a própria pessoa desconectou).
const AGORA = new Date('2026-12-07T15:00:00Z');

test('aviso de risco: texto do aviso de conexão alternativa, versão 2, sem prometer segurança nem esconder o risco', () => {
  assert.equal(RISCO_VERSAO, 2);
  const t = RISCO_TEXTO.toLowerCase();
  for (const trecho of ['método alternativo de integração por qr code', 'desconexões, instabilidade', 'não há garantia de que sua conta permanecerá conectada', 'nova conexão através do qr code', 'api oficial da meta continua sendo a opção preferencial']) assert.ok(t.includes(trecho), trecho);
  for (const proibido of ['100% seguro', 'totalmente seguro', 'nunca será bloqueado', 'sem risco']) assert.ok(!t.includes(proibido), proibido);
  assert.match(RISCO_HASH, /^[0-9a-f]{64}$/);
});

function fake({ conectado = false } = {}) {
  const estado = { conectado, ok: true };
  return {
    estado,
    p: {
      id: 'EVOLUTION', rotulo: 'WhatsApp (QR fake)', riscoBanimento: true, simulavel: false,
      async iniciarPareamento() { return { qr: 'data:image/png;base64,QUJD', imagem: true, expiraEm: new Date(AGORA.getTime() + 60_000).toISOString() }; },
      async estado() { if (!estado.ok) throw new Error('fora'); return { conectado: estado.conectado, estado: estado.conectado ? 'open' : 'close' }; },
      async desconectar() { return true; },
      async enviarTexto() { return { ok: true, id: 'x' }; },
    },
  };
}

async function cenario() {
  const db = abrirBanco(':memory:');
  const f = fake();
  const s = await subir(() => AGORA, { db, provedoresWhatsapp: { MOCK: criarMockProvider({ db, relogio: () => AGORA }), EVOLUTION: f.p } });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  await admin('GET', '/api/whatsapp');
  db.prepare("UPDATE whatsapp_conexoes SET provedor = 'EVOLUTION' WHERE owner_id = ?").run(dono);
  const queda = () => db.prepare('SELECT queda_em q, estado FROM whatsapp_conexoes WHERE owner_id = ?').get(dono);
  return { db, s, admin, dono, f, queda, fechar: () => s.fechar() };
}

test('queda: nunca na primeira conexão; ao cair por /atualizar fica registrada; ao reconectar some', async () => {
  const c = await cenario();
  try {
    let e = (await c.admin('GET', '/api/whatsapp')).corpo;
    assert.equal(e.quedaEm, null, 'nunca conectou: não é queda');
    // QR real do provedor (nada simulado)
    const qr = await c.admin('POST', '/api/whatsapp/parear', {});
    assert.deepEqual([qr.status, qr.corpo.imagem, qr.corpo.qr.startsWith('data:image/')], [200, true, true]);
    // leu o QR
    c.f.estado.conectado = true;
    e = (await c.admin('POST', '/api/whatsapp/atualizar', {})).corpo;
    assert.deepEqual([e.estado, e.quedaEm], ['CONECTADO', null]);
    assert.equal(e.numero, null, 'sem WhatsApp da empresa informado, nenhum número inventado é exibido');
    // o WhatsApp caiu
    c.f.estado.conectado = false;
    e = (await c.admin('POST', '/api/whatsapp/atualizar', {})).corpo;
    assert.deepEqual([e.estado, e.quedaEm], ['DESCONECTADO', AGORA.toISOString()]);
    // reconectou: a queda some
    c.f.estado.conectado = true;
    e = (await c.admin('POST', '/api/whatsapp/atualizar', {})).corpo;
    assert.deepEqual([e.estado, e.quedaEm], ['CONECTADO', null]);
    // o provedor fora do ar NÃO muda o estado nem inventa queda
    c.f.estado.ok = false;
    assert.equal((await c.admin('POST', '/api/whatsapp/atualizar', {})).status, 502);
    assert.deepEqual({ ...c.queda() }, { q: null, estado: 'CONECTADO' });
  } finally { c.fechar(); }
});

test('desconectar manualmente NÃO é queda', async () => {
  const c = await cenario();
  try {
    c.f.estado.conectado = true;
    await c.admin('POST', '/api/whatsapp/atualizar', {});
    const e = (await c.admin('POST', '/api/whatsapp/desconectar', {})).corpo;
    assert.deepEqual([e.estado, e.quedaEm], ['DESCONECTADO', null]);
  } finally { c.fechar(); }
});

test('webhook do Evolution: "close" registra a queda só se estava conectado; "open" limpa', () => {
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana', 'a@b.com', 'h')").run();
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor) VALUES (1, 'EVOLUTION')").run();
  const evento = (state) => processarEventoEvolution(db, cripto, { dono: 1, instancia: 'x' }, { event: 'connection.update', data: { state } }, AGORA);
  const q = () => db.prepare('SELECT queda_em q FROM whatsapp_conexoes WHERE owner_id = 1').get().q;
  evento('close');
  assert.equal(q(), null, 'já estava desconectado');
  evento('open');
  assert.equal(q(), null);
  evento('close');
  assert.equal(q(), AGORA.toISOString());
  evento('open');
  assert.equal(q(), null, 'reconectou');
});
