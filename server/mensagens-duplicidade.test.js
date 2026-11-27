import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { JANELA_DUPLICIDADE_MS } from './services/mensagens.js';

// W7: clique duplo / reenvio do mesmo pedido NUNCA manda a mesma mensagem duas vezes ao mesmo cliente. Falhas e bloqueios não contam
// como envio (quem tenta de novo depois de uma falha precisa conseguir). Passada a janela, reenviar de propósito é permitido.
const clock = { agora: new Date('2026-12-08T15:00:00Z') };
const relogio = () => clock.agora;
const TEXTO = 'Olá, Cláudia! A Academia Alfa lembra que sua mensalidade vence em 2 dias.';
const corpo = (extra = {}) => ({ finalidade: 'cobranca_manual', texto: TEXTO, ...extra });

async function cenario() {
  clock.agora = new Date('2026-12-08T15:00:00Z');
  const db = abrirBanco(':memory:');
  const provedores = { MOCK: criarMockProvider({ db, relogio }) };
  const s = await subir(relogio, { db, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
  const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
  await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
  await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const claudia = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
  const bruno = await criarCliente(admin, plano, { nome: 'Bruno', contato: '(11) 97777-6666' });
  const enviar = (id, c = corpo()) => admin('POST', `/api/clientes/${id}/mensagens`, c);
  const caixa = async () => (await admin('GET', '/api/whatsapp/simulacao')).corpo.itens;
  return { s, db, admin, claudia, bruno, enviar, caixa };
}

test('clique duplo (dois pedidos ao mesmo tempo): sai UMA mensagem; o outro pedido é recusado como duplicado', async () => {
  const c = await cenario();
  try {
    const [a, b] = await Promise.all([c.enviar(c.claudia.id), c.enviar(c.claudia.id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409], JSON.stringify([a.corpo, b.corpo]));
    const recusado = a.status === 409 ? a : b;
    assert.equal(recusado.corpo.codigo, 'DUPLICADA');
    assert.equal((await c.caixa()).length, 1, 'uma só mensagem na caixa');
    assert.equal(c.db.prepare("SELECT COUNT(*) n FROM mensagens_outbox WHERE estado = 'ENVIADA'").get().n, 1);
  } finally { c.s.fechar(); }
});

test('repetir a mesma mensagem logo depois é recusado; texto diferente, outro cliente e depois da janela passam', async () => {
  const c = await cenario();
  try {
    assert.equal((await c.enviar(c.claudia.id)).status, 200);
    const igual = await c.enviar(c.claudia.id);
    assert.deepEqual([igual.status, igual.corpo.codigo], [409, 'DUPLICADA']);
    assert.match(igual.corpo.erro, /acabou de ser enviada/i);
    assert.equal((await c.enviar(c.claudia.id, corpo({ texto: `${TEXTO} Pague hoje.` }))).status, 200, 'texto diferente');
    assert.equal((await c.enviar(c.bruno.id, corpo({ texto: TEXTO.replace('Cláudia', 'Bruno') }))).status, 200, 'outro cliente');
    assert.equal((await c.enviar(c.bruno.id, corpo({ texto: TEXTO.replace('Cláudia', 'Bruno') }))).status, 409);
    clock.agora = new Date(clock.agora.getTime() + JANELA_DUPLICIDADE_MS + 1000);
    assert.equal((await c.enviar(c.claudia.id)).status, 200, 'passada a janela, reenviar de propósito é permitido');
  } finally { c.s.fechar(); }
});

test('falha ou bloqueio NÃO contam como envio: quem tenta de novo depois consegue', async () => {
  const c = await cenario();
  try {
    // bloqueio: desliga o envio, tenta, liga de novo
    await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: false });
    const bloqueado = await c.enviar(c.claudia.id);
    assert.deepEqual([bloqueado.status, bloqueado.corpo.codigo], [409, 'DESLIGADO']);
    await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    assert.equal((await c.enviar(c.claudia.id)).status, 200);
    assert.equal((await c.caixa()).length, 1);
  } finally { c.s.fechar(); }
});

test('provedor LENTO: o segundo pedido chega enquanto o primeiro ainda está enviando e é recusado; só uma chamada ao provedor', { timeout: 8000 }, async () => {
  const c = await cenario();
  try {
    const base = criarMockProvider({ db: c.db, relogio });
    let chamadas = 0;
    let liberar;
    const portao = new Promise((ok) => { liberar = ok; });
    const lento = { ...base, async enviarTexto(...args) { chamadas += 1; await portao; return base.enviarTexto(...args); } };
    const s2 = await subir(relogio, { db: c.db, provedoresWhatsapp: { MOCK: lento } });
    try {
      const a2 = await s2.entrar('ana@b.com', '12345678');
      const p1 = a2('POST', `/api/clientes/${c.claudia.id}/mensagens`, corpo());
      await new Promise((ok) => setTimeout(ok, 150)); // o primeiro já está dentro do provedor, esperando
      const p2 = await a2('POST', `/api/clientes/${c.claudia.id}/mensagens`, corpo());
      assert.deepEqual([p2.status, p2.corpo.codigo], [409, 'DUPLICADA']);
      liberar();
      assert.equal((await p1).status, 200);
      assert.equal(chamadas, 1, 'o provedor foi chamado uma única vez');
    } finally { liberar(); s2.fechar(); }
  } finally { c.s.fechar(); }
});

test('provedor que falha: a trava é liberada (não fica "em andamento" para sempre)', async () => {
  const c = await cenario();
  try {
    const original = c.db; // o provedor de teste é o mesmo da app; simulamos a falha trocando-o por um que lança
    void original;
    const provedores = { MOCK: { ...criarMockProvider({ db: c.db, relogio }), async enviarTexto() { throw new Error('boom'); } } };
    const s2 = await subir(relogio, { db: c.db, provedoresWhatsapp: provedores });
    try {
      const a2 = await s2.entrar('ana@b.com', '12345678');
      const r1 = await a2('POST', `/api/clientes/${c.claudia.id}/mensagens`, corpo());
      assert.equal(r1.status, 502);
      const r2 = await a2('POST', `/api/clientes/${c.claudia.id}/mensagens`, corpo());
      assert.equal(r2.status, 502, 'tenta de novo normalmente: não é "duplicada"');
    } finally { s2.fechar(); }
  } finally { c.s.fechar(); }
});
