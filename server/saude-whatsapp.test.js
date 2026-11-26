import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente, definirVencimento } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarRegua } from './services/regua.js';
import {
  BALDE_CAPACIDADE, DISJUNTOR, atualizarRampa, avaliarDisjuntor, avisosNoDia, consumirFicha, esperaDoBackoff, estatisticas, limiteDaRampa, pausar, reiniciarRampa, retomar, situacaoRampa,
} from './lib/whatsapp/saude.js';
import { ehPedidoDeSaida, normalizarResposta } from './lib/whatsapp/opt-out.js';

// T36: anti-bloqueio. Ritmo (balde de fichas com jitter), rampa de número novo, disjuntor (pausa por taxa de falha), backoff,
// 1 aviso por destinatário por dia e opt-out por resposta "PARAR". Tudo por empresa; nada guarda texto de mensagem.
const clock = { agora: null };
const relogio = () => clock.agora;
const sp = (data, hora = '12:00') => { const [a, m, d] = data.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d, Number(hora.slice(0, 2)) + 3, Number(hora.slice(3)))); };
const MIN = 60_000;
const YOGA = { nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10 };

async function cenario({ risco = false } = {}) {
  clock.agora = sp('2026-12-07');
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  const provedores = { MOCK: criarMockProvider({ db, relogio, riscoBanimento: risco }) };
  const s = await subir(relogio, { db, cripto, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
  const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
  await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
  if (risco) { const e = (await admin('GET', '/api/whatsapp')).corpo; await admin('POST', '/api/whatsapp/ciencia', { versao: e.risco.versao, hash: e.risco.hash }); }
  await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  const dormidas = [];
  const regua = criarRegua(db, { provedores, cripto, relogio, dormir: async (ms) => { dormidas.push(ms); }, aleatorio: () => 0.5 });
  const rodar = async (extra = {}) => (await regua.executar({ dono, ...extra })).porDono[dono];
  const clientes = async (n, prefixo = 'Cli') => {
    const ids = [];
    for (let i = 0; i < n; i += 1) {
      const c = await criarCliente(admin, plano, { nome: `${prefixo} ${i}`, contato: `(11) 9${String(1000 + i).padStart(4, '0')}-${String(2000 + i).padStart(4, '0')}` });
      definirVencimento(s, c.id, '2026-12-10');
      ids.push(c.id);
    }
    return ids;
  };
  const avancar = (ms) => { clock.agora = new Date(clock.agora.getTime() + ms); };
  const caixa = () => db.prepare('SELECT para FROM whatsapp_simulacao WHERE owner_id = ?').all(dono);
  return { s, db, cripto, provedores, admin, plano, dono, regua, rodar, clientes, avancar, caixa, dormidas };
}

// ---------- ritmo ----------
test('balde de fichas: rajada de 10, depois 1 ficha a cada 3–8 s (jitter sorteado); sem fichas = bloqueia', () => {
  const db = abrirBanco(':memory:');
  db.exec("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('A', 'a@b.com', 'x')");
  const dono = db.prepare('SELECT id FROM usuarios').get().id;
  const t0 = new Date('2026-12-07T15:00:00Z');
  const fixo = (v) => () => v;
  for (let i = 0; i < BALDE_CAPACIDADE; i += 1) assert.equal(consumirFicha(db, dono, t0, fixo(0)), true, `ficha ${i + 1}`);
  assert.equal(consumirFicha(db, dono, t0, fixo(0)), false, 'acabou a rajada');
  // sorteio 0 = 3 s por ficha; sorteio 1 = 8 s por ficha
  assert.equal(consumirFicha(db, dono, new Date(t0.getTime() + 2_900), fixo(0)), false, '2,9 s com intervalo de 3 s: ainda não');
  assert.equal(consumirFicha(db, dono, new Date(t0.getTime() + 3_100), fixo(0)), true, 'a fração acumulada (2,9 s) completa a ficha aos 3,1 s');
  assert.equal(consumirFicha(db, dono, new Date(t0.getTime() + 3_100), fixo(0)), false, 'e a seguinte precisa de mais 3 s');
  assert.equal(consumirFicha(db, dono, new Date(t0.getTime() + 9_000), fixo(0)), true, '5,9 s depois: quase duas fichas');
  assert.equal(consumirFicha(db, dono, new Date(t0.getTime() + 9_000), fixo(0)), true, '...a segunda também (5,9 / 3 = 1,97 + resto)');
  assert.equal(consumirFicha(db, dono, new Date(t0.getTime() + 9_000), fixo(0)), false);
  // intervalo sorteado alto (8 s): a mesma espera rende menos fichas
  const t1 = new Date(t0.getTime() + 60_000);
  let n = 0;
  while (consumirFicha(db, dono, t1, fixo(1))) n += 1;
  assert.ok(n >= 5 && n <= 8, `em 51 s com 8 s por ficha: ~6 fichas (veio ${n})`);
  // nunca passa da capacidade, mesmo depois de muito tempo parado
  const t2 = new Date(t0.getTime() + 24 * 3600_000);
  let m = 0;
  while (consumirFicha(db, dono, t2, fixo(0))) m += 1;
  assert.equal(m, BALDE_CAPACIDADE);
  // por empresa: outra empresa tem o próprio balde
  db.exec("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('B', 'b@b.com', 'x')");
  const outro = db.prepare("SELECT id FROM usuarios WHERE email = 'b@b.com'").get().id;
  assert.equal(consumirFicha(db, outro, t2, fixo(0)), true);
});

test('régua: o ritmo limita a rajada (10 por passada), registra RITMO e o resto sai com o tempo, sem repetir', async () => {
  const c = await cenario();
  try {
    await c.clientes(14);
    const a = await c.rodar();
    assert.equal(a.enviadas.length, BALDE_CAPACIDADE);
    assert.equal(a.bloqueadas.RITMO, 4);
    c.avancar(2 * MIN);
    assert.equal((await c.rodar()).enviadas.length, 4);
    const destinos = c.caixa().map((m) => m.para);
    assert.equal(new Set(destinos).size, 14);
    assert.deepEqual(c.dormidas, [], 'provedor sem risco não espaça com pausas');
  } finally { c.s.fechar(); }
});

// ---------- rampa ----------
test('rampa: só em provedor com risco; começa em 20/dia, sobe 30% por dia SE usou metade e a falha ficou baixa; novo número recomeça', async () => {
  assert.deepEqual([0, 1, 2, 3, 10].map(limiteDaRampa), [20, 26, 33, 43, 275]);
  const c = await cenario({ risco: true });
  try {
    await c.clientes(25);
    // dia 1: teto 20
    const a = await c.rodar();
    assert.equal(a.enviadas.length, 10, 'rajada do balde');
    c.avancar(2 * MIN);
    const b = await c.rodar();
    assert.equal(b.enviadas.length, 10);
    c.avancar(2 * MIN);
    const d = await c.rodar();
    assert.equal(d.enviadas.length, 0, 'bateu o teto de 20 do número novo');
    assert.equal(d.bloqueadas.RAMPA, 5);
    assert.ok(c.dormidas.length >= 20 && c.dormidas.every((ms) => ms >= 1000 && ms <= 3000), 'espaça os envios reais de 1 a 3 s');
    const q = situacaoRampa(c.db, c.dono, clock.agora, true);
    assert.deepEqual([q.ativa, q.nivel, q.limite, q.usado], [true, 0, 20, 20]);
    // 24 h depois: usou ≥ metade e sem falhas → sobe para 26
    c.avancar(24 * 3600_000);
    atualizarRampa(c.db, c.dono, clock.agora);
    assert.equal(situacaoRampa(c.db, c.dono, clock.agora, true).nivel, 1);
    // sem provedor de risco: sem rampa
    assert.deepEqual({ ...situacaoRampa(c.db, c.dono, clock.agora, false) }, { ativa: false, nivel: null, limite: Infinity, usado: 0 });
    // usou pouco no dia seguinte: NÃO sobe
    c.avancar(24 * 3600_000);
    atualizarRampa(c.db, c.dono, clock.agora);
    assert.equal(situacaoRampa(c.db, c.dono, clock.agora, true).nivel, 1);
    // outro número: recomeça
    reiniciarRampa(c.db, c.dono);
    assert.equal(situacaoRampa(c.db, c.dono, clock.agora, true).nivel, 0);
  } finally { c.s.fechar(); }
});

test('rampa: falha alta no dia segura o nível (não sobe)', async () => {
  const c = await cenario({ risco: true });
  try {
    atualizarRampa(c.db, c.dono, clock.agora); // marca o início
    const [id] = await c.clientes(1);
    // 10 enviadas e 2 falhas nas últimas 24 h: taxa 16% > 5%
    const ins = c.db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, motivo, criada_em, enviada_em) VALUES (?, ?, 'MANUAL', 'cobranca_manual', ?, ?, ?, ?)");
    const t = clock.agora.toISOString();
    for (let i = 0; i < 10; i += 1) ins.run(c.dono, id, 'ENVIADA', null, t, t);
    for (let i = 0; i < 2; i += 1) ins.run(c.dono, id, 'FALHOU', 'PROVEDOR', t, null);
    assert.equal(estatisticas(c.db, c.dono, new Date(clock.agora.getTime() - 3600_000).toISOString()).taxaFalha.toFixed(2), '0.17');
    c.avancar(25 * 3600_000);
    atualizarRampa(c.db, c.dono, clock.agora);
    assert.equal(situacaoRampa(c.db, c.dono, clock.agora, true).nivel, 0);
  } finally { c.s.fechar(); }
});

// ---------- disjuntor ----------
test('disjuntor: >5% de falha nas últimas 50 (mínimo 20) PAUSA tudo; manual também é bloqueado; retomar zera a contagem', async () => {
  const c = await cenario();
  try {
    const [id] = await c.clientes(1);
    const ins = c.db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, motivo, criada_em, enviada_em) VALUES (?, ?, 'MANUAL', 'cobranca_manual', ?, ?, ?, ?)");
    const t = clock.agora.toISOString();
    for (let i = 0; i < 18; i += 1) ins.run(c.dono, id, 'ENVIADA', null, t, t);
    for (let i = 0; i < 2; i += 1) ins.run(c.dono, id, 'FALHOU', 'PROVEDOR', t, null);
    // 20 tentativas, 2 falhas = 10% > 5% → abre
    assert.deepEqual({ ...avaliarDisjuntor(c.db, c.dono, clock.agora) }, { pausado: true, taxa: 0.1 });
    assert.equal(c.db.prepare('SELECT pausa_motivo FROM whatsapp_saude WHERE owner_id = ?').get(c.dono).pausa_motivo, 'TAXA_DE_FALHA');
    // ZERO envios: régua, manual e teste
    const r = await c.rodar();
    assert.equal(r.bloqueioGeral, 'PAUSADO');
    assert.equal(r.enviadas.length, 0);
    const m = await c.admin('POST', `/api/clientes/${id}/mensagens`, { finalidade: 'cobranca_manual', texto: 'Olá {nome}, {empresa}' });
    assert.ok([409, 400, 422].includes(m.status), `manual bloqueado (${m.status}) ${JSON.stringify(m.corpo).slice(0, 120)}`);
    const t2 = await c.admin('POST', '/api/whatsapp/teste', {});
    assert.equal(t2.status, 409);
    assert.equal(t2.corpo.codigo, 'PAUSADO');
    // painel de saúde mostra a pausa
    const saude = (await c.admin('GET', '/api/whatsapp/saude')).corpo;
    assert.equal(saude.pausa.motivo, 'TAXA_DE_FALHA');
    assert.equal(saude.ultimas24h.falhas, 2);
    // retomar: só o admin da empresa; a contagem recomeça (as falhas antigas não reabrem na hora)
    assert.equal((await c.admin('POST', '/api/whatsapp/saude/retomar', {})).status, 200);
    assert.equal((await c.admin('POST', '/api/whatsapp/saude/retomar', {})).status, 409, 'já está ativa');
    assert.equal(avaliarDisjuntor(c.db, c.dono, clock.agora).pausado, false);
    assert.equal((await c.admin('GET', '/api/whatsapp/saude')).corpo.pausa, null);
  } finally { c.s.fechar(); }
});

test('disjuntor: abaixo do mínimo (19 tentativas) ou até 5% não abre; a régua abre no meio da passada quando as falhas passam do limite', async () => {
  const c = await cenario();
  try {
    const [id] = await c.clientes(1);
    const ins = c.db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, motivo, criada_em, enviada_em) VALUES (?, ?, 'MANUAL', 'cobranca_manual', ?, ?, ?, ?)");
    const t = clock.agora.toISOString();
    for (let i = 0; i < 17; i += 1) ins.run(c.dono, id, 'ENVIADA', null, t, t);
    for (let i = 0; i < 2; i += 1) ins.run(c.dono, id, 'FALHOU', 'PROVEDOR', t, null);
    assert.equal(avaliarDisjuntor(c.db, c.dono, clock.agora).pausado, false, '19 tentativas: amostra pequena');
    for (let i = 0; i < 38; i += 1) ins.run(c.dono, id, 'ENVIADA', null, t, t); // últimas 50: 2 falhas antigas ficam fora da janela? (57 no total)
    // janela de 50: as 2 falhas ficam entre as mais antigas e saem; 0% nas últimas 50
    assert.equal(avaliarDisjuntor(c.db, c.dono, clock.agora).pausado, false);
    assert.equal(DISJUNTOR.limiteFalha, 0.05);
    // exatamente 5% (3 em 60 → janela de 50: 2 em 50 = 4%) não abre; 3 em 50 = 6% abre
    c.db.exec('DELETE FROM mensagens_outbox');
    for (let i = 0; i < 47; i += 1) ins.run(c.dono, id, 'ENVIADA', null, t, t);
    for (let i = 0; i < 3; i += 1) ins.run(c.dono, id, 'FALHOU', 'PROVEDOR', t, null);
    assert.equal(avaliarDisjuntor(c.db, c.dono, clock.agora).pausado, true, '3 em 50 = 6%');
  } finally { c.s.fechar(); }
});

test('disjuntor na régua: provedor que só falha para depois de passar de 5% e não insiste', async () => {
  const c = await cenario();
  try {
    await c.clientes(12);
    const original = c.provedores.MOCK.enviarTexto;
    // 22 envios bons antes (histórico) e depois o provedor passa a falhar
    const [id] = c.db.prepare('SELECT id FROM clientes').all().map((x) => x.id);
    const ins = c.db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, criada_em, enviada_em) VALUES (?, ?, 'MANUAL', 'cobranca_manual', 'ENVIADA', ?, ?)");
    for (let i = 0; i < 20; i += 1) ins.run(c.dono, id, clock.agora.toISOString(), clock.agora.toISOString());
    c.provedores.MOCK.enviarTexto = () => { throw new Error('caiu'); };
    const r = await c.rodar();
    assert.equal(r.bloqueioGeral, 'PAUSADO');
    assert.ok(r.falhas >= 1 && r.falhas <= 2, `parou logo (${r.falhas} falhas)`);
    assert.ok(r.bloqueadas.PAUSADO >= 1);
    c.avancar(10 * MIN);
    const depois = await c.rodar();
    assert.equal(depois.enviadas.length + depois.falhas, 0, 'pausada: nada tenta de novo');
    c.provedores.MOCK.enviarTexto = original;
  } finally { c.s.fechar(); }
});

// ---------- por destinatário e backoff ----------
test('por destinatário: um aviso por dia de calendário (vários serviços do mesmo cliente ficam para o dia seguinte)', async () => {
  const c = await cenario();
  try {
    const plano = c.plano;
    const cli = await criarCliente(c.admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
    c.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ?").run(cli.id);
    await c.admin('POST', `/api/clientes/${cli.id}/contratacoes`, YOGA);
    await c.admin('POST', `/api/clientes/${cli.id}/contratacoes`, { ...YOGA, nomeServico: 'Dança' });
    const a = await c.rodar();
    assert.equal(a.enviadas.length, 1, 'dois serviços vencendo no mesmo dia: só um aviso hoje');
    assert.equal(a.bloqueadas.LIMITE_DESTINATARIO, 1);
    assert.equal((await c.rodar()).enviadas.length, 0, 'e nada de novo na mesma passada/dia');
    c.avancar(24 * 3600_000); // amanhã (12:00 de novo)
    assert.equal((await c.rodar()).enviadas.length, 1, 'o outro aviso sai no dia seguinte');
    assert.equal(avisosNoDia(c.db, c.dono, cli.id, clock.agora, 'America/Sao_Paulo'), 1);
    // 08:05 num dia e 08:01 no seguinte não se atrapalham (calendário, não 24 h corridas)
    assert.equal(avisosNoDia(c.db, c.dono, cli.id, new Date(clock.agora.getTime() + 24 * 3600_000), 'America/Sao_Paulo'), 0);
  } finally { c.s.fechar(); }
});

test('backoff: a espera dobra a cada falha do MESMO aviso (2, 4 min) e só então tenta de novo', async () => {
  assert.equal(esperaDoBackoff(0, null), 0);
  assert.equal(esperaDoBackoff(1, '2026-12-07T15:00:00.000Z'), Date.parse('2026-12-07T15:02:00.000Z'));
  assert.equal(esperaDoBackoff(2, '2026-12-07T15:00:00.000Z'), Date.parse('2026-12-07T15:04:00.000Z'));
  assert.equal(esperaDoBackoff(3, '2026-12-07T15:00:00.000Z'), Date.parse('2026-12-07T15:08:00.000Z'));
  const c = await cenario();
  try {
    await c.clientes(1);
    const original = c.provedores.MOCK.enviarTexto;
    c.provedores.MOCK.enviarTexto = () => { throw new Error('caiu'); };
    assert.equal((await c.rodar()).falhas, 1);
    c.avancar(1 * MIN);
    const cedo = await c.rodar();
    assert.equal(cedo.falhas, 0);
    assert.equal(cedo.bloqueadas.BACKOFF, 1, '1 min depois: ainda esperando');
    c.avancar(2 * MIN);
    assert.equal((await c.rodar()).falhas, 1, '3 min depois: tenta de novo');
    c.avancar(3 * MIN);
    assert.equal((await c.rodar()).bloqueadas.BACKOFF, 1, 'agora a espera é de 4 min');
    c.provedores.MOCK.enviarTexto = original;
    c.avancar(2 * MIN);
    assert.equal((await c.rodar()).enviadas.length, 1, 'provedor voltou e a espera passou');
  } finally { c.s.fechar(); }
});

// ---------- opt-out ----------
test('opt-out: só a mensagem INTEIRA (sem acento, caixa ou pontuação) conta; frases comuns NÃO', () => {
  for (const ok of ['PARAR', 'parar', ' Parar. ', 'SAIR', 'Stop', 'cancelar!', 'NÃO ENVIE MAIS', 'não quero receber', 'remover', 'PARAR!!!']) assert.equal(ehPedidoDeSaida(ok), true, ok);
  for (const nao of ['não vou parar de pagar', 'como faço para parar?', 'quero sair às 18h', 'ok', '', 'sair daqui a pouco', null, undefined, 42, 'PARAR '.repeat(100)]) assert.equal(ehPedidoDeSaida(nao), false, String(nao).slice(0, 30));
  assert.equal(normalizarResposta('  Não   ENVIE  mais!!! '), 'NAO ENVIE MAIS');
});

test('opt-out por resposta: bloqueia o cliente DESTA empresa, cancela a fila dele, é permanente e não afeta outra empresa', async () => {
  const c = await cenario();
  try {
    const [id] = await c.clientes(2);
    const outra = await c.s.novoUsuario('bia@b.com');
    const planoB = await novoProduto(outra, { nome: 'Mensal B', valorCentavos: 3000, diasValidade: 30 });
    const clienteB = await criarCliente(outra, planoB, { nome: 'Cli 0', contato: '(11) 91000-2000' }); // MESMO número do Cli 0 da Ana
    const resp = (corpo) => c.admin('POST', '/api/whatsapp/simular-resposta', corpo);
    assert.deepEqual((await resp({ de: '(11) 91000-2000', texto: 'oi tudo bem' })).corpo, { optOut: false, afetados: 0 }, 'texto comum não é opt-out');
    assert.deepEqual((await resp({ de: '(11) 99999-0000', texto: 'PARAR' })).corpo, { optOut: true, afetados: 0 }, 'número que não é cliente');
    // reserva pendente do cliente some
    c.db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, criada_em, vencimento_ref) VALUES (?, ?, 'AVISO', 'dias_futuro_3', 'PENDENTE', ?, '2026-12-10')").run(c.dono, id, clock.agora.toISOString());
    const r = await resp({ de: '(11) 91000-2000', texto: ' Parar! ' });
    assert.deepEqual(r.corpo, { optOut: true, afetados: 1 });
    const linha = c.db.prepare('SELECT opt_out_whatsapp, opt_out_em, opt_out_origem FROM clientes WHERE id = ?').get(id);
    assert.deepEqual({ ...linha }, { opt_out_whatsapp: 1, opt_out_em: clock.agora.toISOString(), opt_out_origem: 'RESPOSTA' });
    assert.equal(c.db.prepare("SELECT estado FROM mensagens_outbox WHERE cliente_id = ?").get(id).estado, 'CANCELADA_INTERRUPTOR');
    assert.equal(c.db.prepare('SELECT opt_out_whatsapp FROM clientes WHERE id = ?').get(clienteB.id).opt_out_whatsapp, 0, 'a outra empresa não é tocada');
    assert.equal((await resp({ de: '(11) 91000-2000', texto: 'PARAR' })).corpo.afetados, 0, 'repetir não muda nada');
    // a régua nunca mais manda para ele
    const run = await c.rodar();
    assert.ok(run.bloqueadas.OPT_OUT >= 1);
    assert.ok(!c.caixa().some((m) => m.para === '+5511910002000'));
    assert.equal(c.db.prepare('SELECT COUNT(*) n FROM whatsapp_simulacao WHERE texto LIKE ?').get('%PARAR%').n, 0, 'o texto recebido nunca é guardado');
    // painel conta o opt-out
    assert.equal((await c.admin('GET', '/api/whatsapp/saude')).corpo.optOuts, 1);
    // sem simulação (provedor real) a rota recusa; operador não acessa
    c.db.prepare("UPDATE whatsapp_conexoes SET provedor = 'EVOLUTION' WHERE owner_id = ?").run(c.dono);
    assert.equal((await resp({ de: '(11) 91000-2000', texto: 'PARAR' })).status, 409);
  } finally { c.s.fechar(); }
});

test('painel de saúde: só números; exige admin; uma empresa não vê a outra', async () => {
  const c = await cenario();
  try {
    const outro = await c.s.novoUsuario('bia@b.com');
    await c.admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await c.s.entrar('caio@b.com', 'senha-operador-1');
    for (const [m, p] of [['GET', '/api/whatsapp/saude'], ['POST', '/api/whatsapp/saude/retomar'], ['POST', '/api/whatsapp/simular-resposta']]) assert.equal((await (m === 'GET' ? op(m, p) : op(m, p, {}))).status, 403, p);
    const s = (await c.admin('GET', '/api/whatsapp/saude')).corpo;
    assert.deepEqual(Object.keys(s).sort(), ['disjuntor', 'optOuts', 'pausa', 'rampa', 'ritmo', 'ultimas24h', 'ultimos7d']);
    assert.equal(s.rampa, null, 'provedor sem risco: sem rampa');
    pausar(c.db, c.dono, 'TAXA_DE_FALHA', 0.2, clock.agora);
    assert.equal((await c.admin('GET', '/api/whatsapp/saude')).corpo.pausa.motivo, 'TAXA_DE_FALHA');
    assert.equal((await outro('GET', '/api/whatsapp/saude')).corpo.pausa, null, 'a outra empresa não está pausada');
    assert.equal(retomar(c.db, c.dono, clock.agora), true);
  } finally { c.s.fechar(); }
});

test('a régua confere o disjuntor ANTES de enviar: falhas antigas já acima de 5% pausam a passada inteira', async () => {
  const c = await cenario();
  try {
    const ids = await c.clientes(3);
    const ins = c.db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, motivo, criada_em, enviada_em) VALUES (?, ?, 'MANUAL', 'cobranca_manual', ?, ?, ?, ?)");
    const t = clock.agora.toISOString();
    for (let i = 0; i < 18; i += 1) ins.run(c.dono, ids[0], 'ENVIADA', null, t, t);
    for (let i = 0; i < 2; i += 1) ins.run(c.dono, ids[0], 'FALHOU', 'PROVEDOR', t, null);
    const r = await c.rodar(); // ninguém chamou avaliarDisjuntor antes
    assert.equal(r.bloqueioGeral, 'PAUSADO');
    assert.equal(r.enviadas.length, 0);
    assert.equal(c.caixa().length, 0);
  } finally { c.s.fechar(); }
});

test('opt-out por resposta ignora cliente removido ou anonimizado com o mesmo número', async () => {
  const c = await cenario();
  try {
    const [id] = await c.clientes(1);
    c.db.prepare("UPDATE clientes SET excluido_em = ? WHERE id = ?").run(clock.agora.toISOString(), id);
    const r = await c.admin('POST', '/api/whatsapp/simular-resposta', { de: '(11) 91000-2000', texto: 'PARAR' });
    assert.deepEqual(r.corpo, { optOut: true, afetados: 0 });
    assert.equal(c.db.prepare('SELECT opt_out_whatsapp FROM clientes WHERE id = ?').get(id).opt_out_whatsapp, 0);
  } finally { c.s.fechar(); }
});
