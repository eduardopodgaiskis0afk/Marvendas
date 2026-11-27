import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarServicoMensagens } from './services/mensagens.js';
import { criarRegua } from './services/regua.js';

// O6: histórico por mensagem (solicitada → aceita → entregue → lida, ou falhou/bloqueada com motivo), reprocessar falha de aviso
// automático, agendar envio manual (fila + worker, respeitando janela e todas as guardas), cancelar e tentar de novo.
const clock = { agora: null };
const relogio = () => clock.agora;
const SP = (data, hora) => new Date(`${data}T${hora}:00-03:00`);

async function cenario() {
  clock.agora = SP('2026-12-07', '10:00');
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  const mock = criarMockProvider({ db, relogio });
  const provedores = { MOCK: mock };
  const s = await subir(relogio, { db, cripto, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777' });
  const plano = await novoProduto(admin, { nome: 'Yoga', valorCentavos: 10000, diasValidade: 30 });
  const cli = await criarCliente(admin, plano, { nome: 'Bia Souza', contato: '(11) 97777-6666' });
  const { qr } = (await admin('POST', '/api/whatsapp/parear')).corpo;
  await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
  assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).status, 200);
  const worker = criarServicoMensagens(db, { provedores, cripto, relogio });
  const agendar = (extra = {}) => admin('POST', `/api/clientes/${cli.id}/mensagens/agendar`, { finalidade: 'cobranca_manual', texto: 'Olá, Bia! A Academia Alfa lembra do seu Yoga.', agendarPara: SP('2026-12-07', '15:00').toISOString(), ...extra });
  return { db, s, admin, dono, cli, worker, agendar, fechar: () => s.fechar() };
}

test('O6 agendar: valida conteúdo, data e janela; o texto fica cifrado e nunca volta; cancelar apaga o texto', async () => {
  const c = await cenario();
  try {
    assert.match((await c.agendar({ agendarPara: SP('2026-12-07', '09:00').toISOString() })).corpo.erro, /5 minutos/, 'passado');
    assert.match((await c.agendar({ agendarPara: SP('2026-12-07', '21:30').toISOString() })).corpo.erro, /entre 8h e 20h/);
    assert.match((await c.agendar({ agendarPara: SP('2027-03-01', '10:00').toISOString() })).corpo.erro, /60 dias/);
    assert.match((await c.agendar({ texto: 'Olá, Bia! Sem citar a empresa.' })).corpo.erro, /nome da empresa/);
    assert.match((await c.agendar({ texto: 'Olá, {nome}! Academia Alfa.' })).corpo.erro, /variável/);
    const r = await c.agendar();
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const linha = c.db.prepare('SELECT * FROM mensagens_agendadas WHERE id = ?').get(r.corpo.id);
    assert.equal(linha.estado, 'AGENDADA');
    assert.ok(linha.texto_cifrado && !linha.texto_cifrado.includes('Bia'), 'texto cifrado');
    const lista = (await c.admin('GET', '/api/mensagens/agendadas')).corpo.itens;
    assert.equal(lista.length, 1);
    assert.ok(!JSON.stringify(lista).includes('lembra do seu Yoga'), 'o texto não sai na lista');
    assert.equal(lista[0].podeCancelar, true);
    const outra = await c.s.novoUsuario('bia@b.com');
    assert.equal((await outra('POST', `/api/mensagens/agendadas/${r.corpo.id}/cancelar`)).status, 404, 'de outra empresa');
    assert.equal((await c.admin('POST', `/api/mensagens/agendadas/${r.corpo.id}/cancelar`)).status, 200);
    const depois = c.db.prepare('SELECT estado, texto_cifrado FROM mensagens_agendadas WHERE id = ?').get(r.corpo.id);
    assert.deepEqual([depois.estado, depois.texto_cifrado], ['CANCELADA', null]);
    assert.equal((await c.admin('POST', `/api/mensagens/agendadas/${r.corpo.id}/cancelar`)).status, 409);
  } finally { c.fechar(); }
});

test('O6 worker: envia só na hora certa, uma vez; bloqueio vira BLOQUEADA com motivo; "tentar de novo" volta para a fila', async () => {
  const c = await cenario();
  try {
    const id = (await c.agendar()).corpo.id;
    assert.equal((await c.worker.processarAgendadas()).enviadas, 0, 'antes da hora nada sai');
    clock.agora = SP('2026-12-07', '15:01');
    const [a, b] = await Promise.all([c.worker.processarAgendadas(), c.worker.processarAgendadas()]);
    assert.equal(a.enviadas + b.enviadas, 1, 'duas passadas ao mesmo tempo: sai UMA vez');
    const linha = c.db.prepare('SELECT * FROM mensagens_agendadas WHERE id = ?').get(id);
    assert.deepEqual([linha.estado, linha.texto_cifrado], ['ENVIADA', null]);
    const o = c.db.prepare('SELECT * FROM mensagens_outbox WHERE id = ?').get(linha.outbox_id);
    assert.deepEqual([o.tipo, o.estado], ['MANUAL', 'ENVIADA']);

    // segundo agendamento, com o WhatsApp desligado na hora
    clock.agora = SP('2026-12-07', '15:30');
    const id2 = (await c.agendar({ texto: 'Olá, Bia! A Academia Alfa avisa: amanhã tem aula.', agendarPara: SP('2026-12-07', '16:00').toISOString() })).corpo.id;
    await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: false });
    clock.agora = SP('2026-12-07', '16:05');
    assert.equal((await c.worker.processarAgendadas()).bloqueadas, 1);
    const bl = c.db.prepare('SELECT estado, motivo, texto_cifrado FROM mensagens_agendadas WHERE id = ?').get(id2);
    assert.deepEqual([bl.estado, bl.motivo], ['BLOQUEADA', 'DESLIGADO']);
    assert.ok(bl.texto_cifrado, 'guarda o texto para tentar de novo');
    assert.equal((await c.admin('POST', `/api/mensagens/agendadas/${id2}/tentar-de-novo`)).status, 200);
    await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    assert.equal((await c.worker.processarAgendadas()).enviadas, 1);

    // fora da janela: espera (não envia, não perde)
    clock.agora = SP('2026-12-07', '19:50');
    const id3 = (await c.agendar({ texto: 'Olá, Bia! Academia Alfa: até logo.', agendarPara: SP('2026-12-07', '19:58').toISOString() })).corpo.id;
    clock.agora = SP('2026-12-07', '20:10');
    assert.equal((await c.worker.processarAgendadas()).adiadas, 1);
    assert.equal(c.db.prepare('SELECT estado FROM mensagens_agendadas WHERE id = ?').get(id3).estado, 'AGENDADA');
  } finally { c.fechar(); }
});

test('O6 histórico: etapas reais por mensagem e filtro; motivo da falha; nunca o texto', async () => {
  const c = await cenario();
  try {
    const env = await c.admin('POST', `/api/clientes/${c.cli.id}/mensagens`, { finalidade: 'cobranca_manual', texto: 'Olá, Bia! Academia Alfa: segue a cobrança.' });
    assert.equal(env.corpo.estado, 'ENVIADA', JSON.stringify(env.corpo));
    const ins = (estado, extra = {}) => c.db.prepare(`INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, motivo, criada_em, enviada_em, entregue_em, lida_em)
      VALUES (?, ?, 'MANUAL', 'cobranca_manual', ?, ?, ?, ?, ?, ?)`).run(c.dono, c.cli.id, estado, extra.motivo ?? null, '2026-12-07T13:00:00.000Z', estado === 'ENVIADA' ? '2026-12-07T13:00:01.000Z' : null, extra.entregue ?? null, extra.lida ?? null);
    ins('ENVIADA', { entregue: '2026-12-07T13:00:05.000Z' });
    ins('ENVIADA', { entregue: '2026-12-07T13:00:05.000Z', lida: '2026-12-07T13:02:00.000Z' });
    ins('FALHOU', { motivo: 'PROVEDOR' });
    const h = (await c.admin('GET', '/api/mensagens')).corpo;
    assert.equal(h.total, 4);
    assert.deepEqual(h.itens.map((i) => i.etapa), ['FALHOU', 'LIDA', 'ENTREGUE', 'ACEITA']);
    assert.equal(h.itens[0].motivo, 'PROVEDOR');
    assert.equal(h.itens[0].podeReprocessar, false, 'manual não guarda o texto');
    assert.ok(h.itens[1].solicitadaEm && h.itens[1].aceitaEm && h.itens[1].entregueEm && h.itens[1].lidaEm);
    assert.ok(!JSON.stringify(h).includes('segue a cobrança'));
    assert.deepEqual((await c.admin('GET', '/api/mensagens?etapa=LIDA')).corpo.itens.map((i) => i.etapa), ['LIDA']);
    assert.equal((await c.admin('GET', '/api/mensagens?etapa=XPTO')).status, 400);
    const manual = h.itens[0].id;
    assert.equal((await c.admin('POST', `/api/mensagens/${manual}/reprocessar`)).corpo.codigo, 'MANUAL');
  } finally { c.fechar(); }
});

test('O6 reprocessar: falhas de um aviso automático deixam de contar; o histórico da falha fica', async () => {
  const c = await cenario();
  try {
    // aviso de "faltam 3 dias" é o do dia (vencimento 10/12, hoje 07/12)
    const k = c.db.prepare('SELECT id FROM contratacoes WHERE cliente_id = ?').get(c.cli.id);
    c.db.prepare("UPDATE contratacoes SET proximo_vencimento = '2026-12-10' WHERE id = ?").run(k.id);
    k.proximo_vencimento = '2026-12-10';
    const cob = Number(c.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado) VALUES (?, ?, ?, 10000, '2026-12-10', 'PENDENTE')").run(c.dono, c.cli.id, k.id).lastInsertRowid);
    const regua = criarRegua(c.db, { provedores: { MOCK: criarMockProvider({ db: c.db, relogio }) }, cripto: criarCripto(chavesDoAmbiente()), relogio });
    const planejadas = async () => (await regua.executar({ dono: c.dono, enviar: false })).porDono[c.dono].planejadas.filter((p) => p.cobrancaId === cob).length;
    const ids = [1, 2, 3].map(() => Number(c.db.prepare(`INSERT INTO mensagens_outbox (owner_id, cliente_id, contratacao_id, cobranca_id, tipo, finalidade, estado, motivo, criada_em, vencimento_ref)
      VALUES (?, ?, ?, ?, 'AVISO', 'dias_futuro_3', 'FALHOU', 'PROVEDOR', '2026-12-07T12:00:00.000Z', ?)`).run(c.dono, c.cli.id, k.id, cob, k.proximo_vencimento ?? '2026-12-10').lastInsertRowid));
    assert.equal(await planejadas(), 0, '3 falhas: a régua desistiu deste aviso');
    const item = (await c.admin('GET', '/api/mensagens?etapa=FALHOU')).corpo.itens.find((i) => i.id === ids[0]);
    assert.equal(item.podeReprocessar, true);
    const r = await c.admin('POST', `/api/mensagens/${ids[0]}/reprocessar`);
    assert.deepEqual(r.corpo, { ok: true, liberadas: 3 });
    assert.equal(c.db.prepare("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE cobranca_id = ? AND estado = 'FALHOU' AND reprocessada_em IS NULL").get(cob).n, 0);
    assert.equal(c.db.prepare("SELECT COUNT(*) AS n FROM mensagens_outbox WHERE cobranca_id = ? AND estado = 'FALHOU'").get(cob).n, 3, 'histórico mantido');
    assert.equal(await planejadas(), 1, 'depois de reprocessar, a régua volta a planejar o aviso');
    assert.equal((await c.admin('GET', '/api/mensagens?etapa=FALHOU')).corpo.itens.find((i) => i.id === ids[0]).podeReprocessar, false);
    const outra = await c.s.novoUsuario('bia@b.com');
    assert.equal((await outra('POST', `/api/mensagens/${ids[1]}/reprocessar`)).status, 404);
  } finally { c.fechar(); }
});

test('O6: cliente anonimizado tem os envios agendados cancelados e o texto apagado', async () => {
  const c = await cenario();
  try {
    const id = (await c.agendar()).corpo.id;
    const r = await c.admin('POST', `/api/clientes/${c.cli.id}/anonimizar`, { confirmar: true });
    assert.ok(r.status < 300, JSON.stringify(r.corpo));
    const a = c.db.prepare('SELECT estado, motivo, texto_cifrado FROM mensagens_agendadas WHERE id = ?').get(id);
    assert.deepEqual([a.estado, a.motivo, a.texto_cifrado], ['CANCELADA', 'CLIENTE_REMOVIDO', null]);
  } finally { c.fechar(); }
});
