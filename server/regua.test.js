import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente, definirVencimento } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarLogger } from './lib/logger.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarJobs } from './jobs/index.js';
import { LIMITE_POR_EXECUCAO, MAX_FALHAS, criarRegua, etapaAtual, etapasDe } from './services/regua.js';

// T35b: régua automática. Idempotente e calculada do ESTADO: um aviso por (cobrança, etapa, vencimento); o que ficou para trás não
// é enviado de uma vez; pago/suspenso/removido não recebe aviso; vencimento alterado reprograma; guardas no instante do envio
// (interruptor, janela 8–20h, opt-out, notificações, telefone, empresa); falha repete até 3 vezes; batimento para a tela.
const clock = { agora: null };
const relogio = () => clock.agora;
// 'AAAA-MM-DD' + hora local de São Paulo (UTC-3) → instante
const sp = (data, hora = '12:00') => {
  const [a, m, d] = data.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d, Number(hora.slice(0, 2)) + 3, Number(hora.slice(3))));
};
const YOGA = { nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10 };

async function cenario({ ligar = true } = {}) {
  clock.agora = sp('2026-12-01');
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  const provedores = { MOCK: criarMockProvider({ db, relogio }) };
  const s = await subir(relogio, { db, cripto, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const outro = await s.novoUsuario('bia@b.com');
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
  const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
  await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
  if (ligar) await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const claudia = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
  const yoga = (await admin('POST', `/api/clientes/${claudia.id}/contratacoes`, YOGA)).corpo;
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  // o serviço do cadastro da Cláudia também seria avisado; aqui o foco é o serviço Yoga (o cadastro simples tem teste próprio)
  db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(claudia.id);
  const regua = criarRegua(db, { provedores, cripto, relogio });
  // a sessão dura 12 h: depois de avançar o relógio, entra de novo
  const login = (email = 'ana@b.com') => s.entrar(email, '12345678');
  const dia = (data, hora) => { clock.agora = sp(data, hora); };
  const rodar = async (extra = {}) => (await regua.executar({ dono, ...extra })).porDono[dono];
  const caixa = () => db.prepare('SELECT tipo, para, texto FROM whatsapp_simulacao WHERE owner_id = ? ORDER BY id').all(dono).map((l) => ({ ...l }));
  const outbox = () => db.prepare('SELECT tipo, finalidade, vencimento_ref, estado, motivo, hash_texto FROM mensagens_outbox WHERE owner_id = ? ORDER BY id').all(dono).map((l) => ({ ...l }));
  return { s, db, provedores, cripto, admin, outro, plano, claudia, yoga, dono, regua, login, dia, rodar, caixa, outbox };
}

// ---------- etapas (puras) ----------
test('etapas: antes, no dia e depois; vale a mais recente já alcançada; velha demais não avisa', () => {
  const k = { aviso_antes: '[3,1]', aviso_no_vencimento: 1, aviso_apos: '[1,3,7]' };
  assert.deepEqual(etapasDe(k).map((e) => e.finalidade), ['dias_futuro_3', 'dias_futuro_1', 'vencimento_hoje', 'dias_atraso_1', 'dias_atraso_3', 'dias_atraso_7']);
  const em = (d) => etapaAtual(k, '2026-12-10', d)?.finalidade ?? null;
  assert.deepEqual(
    ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-16', '2026-12-17', '2026-12-24', '2026-12-25'].map(em),
    [null, 'dias_futuro_3', 'dias_futuro_3', 'dias_futuro_1', 'vencimento_hoje', 'dias_atraso_1', 'dias_atraso_1', 'dias_atraso_3', 'dias_atraso_3', 'dias_atraso_7', 'dias_atraso_7', null],
  );
  assert.deepEqual(etapasDe({ aviso_antes: '[]', aviso_no_vencimento: 0, aviso_apos: '[]' }), []);
  assert.equal(etapaAtual({ aviso_antes: '[]', aviso_no_vencimento: 0, aviso_apos: '[]' }, '2026-12-10', '2026-12-10'), null);
  assert.deepEqual(etapasDe({ aviso_antes: 'lixo', aviso_no_vencimento: 1, aviso_apos: '{"a":1}' }).map((e) => e.finalidade), ['vencimento_hoje'], 'dado corrompido não derruba');
});

// ---------- ciclo ----------
test('ciclo do vencimento: a cobrança nasce no 1º aviso e sai UM aviso por etapa, dia a dia, sem repetir', async () => {
  const { s, db, dia, rodar, caixa, outbox, claudia } = await cenario();
  try {
    dia('2026-12-06');
    assert.deepEqual([(await rodar()).enviadas.length, db.prepare('SELECT COUNT(*) n FROM cobrancas WHERE contratacao_id IN (SELECT id FROM contratacoes WHERE origem = ?)').get('MANUAL').n], [0, 0]);
    dia('2026-12-07');
    const r = await rodar();
    assert.deepEqual([r.enviadas.length, r.enviadas[0].finalidade, r.enviadas[0].clienteId], [1, 'dias_futuro_3', claudia.id]);
    assert.match(caixa()[0].texto, /Olá, Cláudia! A Academia Alfa lembra que Yoga vence em 3 dias \(10\/12\/2026\)\. Valor: R\$ 100,00\./);
    assert.deepEqual([caixa()[0].tipo, caixa()[0].para], ['COBRANCA', '+5511912345678']);
    assert.equal((await rodar()).enviadas.length, 0, 'mesma etapa, mesmo dia: nada de novo');
    dia('2026-12-08');
    assert.equal((await rodar()).enviadas.length, 0, 'ainda é a mesma etapa');
    for (const [d, fin] of [['2026-12-09', 'dias_futuro_1'], ['2026-12-10', 'vencimento_hoje'], ['2026-12-11', 'dias_atraso_1'], ['2026-12-13', 'dias_atraso_3'], ['2026-12-17', 'dias_atraso_7']]) {
      dia(d);
      assert.deepEqual((await rodar()).enviadas.map((e) => e.finalidade), [fin], d);
      assert.equal((await rodar()).enviadas.length, 0, `${d}: repetir a passada não envia de novo`);
    }
    dia('2026-12-30');
    assert.equal((await rodar()).enviadas.length, 0, 'acabou a régua: não insiste');
    assert.equal(caixa().length, 6);
    // a fila guarda só fatos e o hash (nunca o texto)
    const o = outbox();
    assert.deepEqual(o.map((x) => [x.tipo, x.finalidade, x.vencimento_ref, x.estado]), ['dias_futuro_3', 'dias_futuro_1', 'vencimento_hoje', 'dias_atraso_1', 'dias_atraso_3', 'dias_atraso_7'].map((f) => ['AVISO', f, '2026-12-10', 'ENVIADA']));
    assert.ok(o.every((x) => /^[0-9a-f]{64}$/.test(x.hash_texto)));
    assert.ok(!JSON.stringify(o).includes('Cláudia'));
  } finally { s.fechar(); }
});

test('recuperação: se a régua ficou parada, manda só a etapa de HOJE (nunca as que ficaram para trás)', async () => {
  const { s, dia, rodar, caixa } = await cenario();
  try {
    dia('2026-12-10');
    const r = await rodar();
    assert.deepEqual(r.enviadas.map((e) => e.finalidade), ['vencimento_hoje']);
    assert.equal(caixa().length, 1);
  } finally { s.fechar(); }
});

test('pagamento: cancela os avisos seguintes, manda UMA confirmação e o próximo ciclo recomeça', async () => {
  const { s, admin, login, dia, rodar, caixa, outbox, yoga } = await cenario();
  try {
    dia('2026-12-07'); await rodar();
    dia('2026-12-08');
    const u = await login();
    const atual = (await u('GET', `/api/contratacoes/${yoga.id}`)).corpo;
    assert.equal((await u('POST', `/api/contratacoes/${yoga.id}/pagamento`, { versao: atual.versao })).status, 200);
    const r = await rodar();
    assert.deepEqual(r.enviadas.map((e) => [e.tipo, e.finalidade]), [['CONFIRMACAO', 'pagamento_confirmado']]);
    assert.match(caixa().at(-1).texto, /A Academia Alfa confirmou o pagamento de Yoga \(R\$ 100,00\)\. Obrigado! Próximo vencimento: 10\/01\/2027\./);
    assert.equal(caixa().at(-1).tipo, 'CONFIRMACAO');
    dia('2026-12-09'); assert.equal((await rodar()).enviadas.length, 0, 'cobrança paga não recebe "falta 1 dia"');
    dia('2026-12-10'); assert.equal((await rodar()).enviadas.length, 0);
    dia('2026-12-25'); assert.equal((await rodar()).enviadas.length, 0);
    // próximo ciclo (vence em 10/01): cobrança e aviso nascem em 07/01
    dia('2027-01-07');
    const n = await rodar();
    assert.deepEqual(n.enviadas.map((e) => [e.finalidade, e.vencimento]), [['dias_futuro_3', '2027-01-10']]);
    assert.equal(outbox().filter((x) => x.tipo === 'CONFIRMACAO').length, 1);
    void admin;
  } finally { s.fechar(); }
});

test('serviço suspenso ou cliente removido: a cobrança pendente é cancelada e nenhum aviso sai; reativar retoma', async () => {
  const { s, db, dia, rodar, caixa, yoga, claudia } = await cenario();
  try {
    dia('2026-12-07');
    await rodar(); // 1º aviso
    const antes = caixa().length;
    db.prepare("UPDATE contratacoes SET status = 'SUSPENSA' WHERE id = ?").run(yoga.id); // por fora (p. ex. migração/legado)
    dia('2026-12-09');
    const r = await regua(s).executar({ dono: null });
    assert.ok(r.sincronizadas.canceladas >= 1);
    assert.equal(db.prepare("SELECT cancelada_motivo FROM cobrancas WHERE contratacao_id = ?").get(yoga.id).cancelada_motivo, 'SUSPENSAO');
    assert.equal(caixa().length, antes, 'suspenso: nenhum aviso');
    dia('2026-12-10'); await regua(s).executar({});
    assert.equal(caixa().length, antes);
    // reativa: a cobrança do ciclo é criada de novo e os avisos voltam (hoje = vencimento)
    db.prepare("UPDATE contratacoes SET status = 'ATIVA' WHERE id = ?").run(yoga.id);
    await regua(s).executar({});
    assert.equal(caixa().length, antes + 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cobrancas WHERE contratacao_id = ? AND estado = 'PENDENTE'").get(yoga.id).n, 1);
    // cliente removido: some tudo
    db.prepare("UPDATE clientes SET excluido_em = CURRENT_TIMESTAMP WHERE id = ?").run(claudia.id);
    dia('2026-12-11'); await regua(s).executar({});
    assert.equal(caixa().length, antes + 1);
    assert.equal(db.prepare("SELECT cancelada_motivo FROM cobrancas WHERE contratacao_id = ? AND estado = 'CANCELADA' ORDER BY id DESC").get(yoga.id).cancelada_motivo, 'CLIENTE_REMOVIDO');
  } finally { s.fechar(); }
  function regua(srv) { return criarRegua(srv.db, { provedores: { MOCK: criarMockProvider({ db: srv.db, relogio }) }, cripto: criarCripto(chavesDoAmbiente()), relogio }); }
});

test('vencimento alterado: os avisos são reprogramados para a nova data (o aviso da etapa vale por vencimento)', async () => {
  const { s, db, login, dia, rodar, caixa, outbox, yoga } = await cenario();
  try {
    dia('2026-12-07'); await rodar();
    dia('2026-12-08');
    const u = await login();
    const atual = (await u('GET', `/api/contratacoes/${yoga.id}`)).corpo;
    const r = await u('PATCH', `/api/contratacoes/${yoga.id}`, { versao: atual.versao, escopo: 'FUTURAS', proximoVencimento: '2026-12-20' });
    assert.equal(r.corpo.cobranca.acao, 'atualizada', 'a cobrança acompanhou a nova data');
    assert.equal((await rodar()).enviadas.length, 0, 'ainda cedo para o novo vencimento');
    dia('2026-12-10'); assert.equal((await rodar()).enviadas.length, 0, 'o vencimento antigo não avisa mais');
    dia('2026-12-17');
    const n = await rodar();
    assert.deepEqual(n.enviadas.map((e) => [e.finalidade, e.vencimento]), [['dias_futuro_3', '2026-12-20']]);
    assert.deepEqual(outbox().map((x) => [x.finalidade, x.vencimento_ref]), [['dias_futuro_3', '2026-12-10'], ['dias_futuro_3', '2026-12-20']]);
    assert.match(caixa().at(-1).texto, /vence em 3 dias \(20\/12\/2026\)/);
    void db;
  } finally { s.fechar(); }
});

test('cliente do cadastro simples: gera cobrança, avisa, acompanha a edição do vencimento e a renovação dá baixa na cobrança', async () => {
  const { s, db, admin, login, plano, dia, rodar, caixa } = await cenario();
  try {
    const beto = await criarCliente(admin, plano, { nome: 'Beto', contato: '(21) 98888-7777' });
    definirVencimento(s, beto.id, '2026-12-10');
    dia('2026-12-07');
    const r = await rodar();
    assert.ok(r.enviadas.some((e) => e.clienteId === beto.id && e.finalidade === 'dias_futuro_3'));
    const cob = db.prepare("SELECT id, vencimento_ref, estado FROM cobrancas WHERE cliente_id = ? AND estado = 'PENDENTE'").get(beto.id);
    assert.equal(cob.vencimento_ref, '2026-12-10');
    // edita o vencimento do cadastro: a cobrança pendente acompanha
    const u = await login();
    assert.equal((await u('PUT', `/api/clientes/${beto.id}`, { nome: 'Beto', produtoId: Number(plano.id), contato: '(21) 98888-7777', vencimento: '2026-12-20' })).status, 200);
    const r2 = (await criarRegua(db, { provedores: { MOCK: criarMockProvider({ db, relogio }) }, cripto: criarCripto(chavesDoAmbiente()), relogio }).executar({})).sincronizadas;
    assert.equal(r2.reapontadas, 1);
    assert.equal(db.prepare('SELECT vencimento_ref FROM cobrancas WHERE id = ?').get(cob.id).vencimento_ref, '2026-12-20');
    // renovar manualmente: a cobrança pendente do vencimento vira PAGA (não nasce uma segunda)
    const ren = await u('POST', `/api/clientes/${beto.id}/renovar`, { vencimentoAtual: '2026-12-20' });
    assert.equal(ren.status, 200);
    assert.deepEqual(db.prepare('SELECT id, estado FROM cobrancas WHERE cliente_id = ? AND vencimento_ref = ?').all(beto.id, '2026-12-20').map((x) => ({ ...x })), [{ id: cob.id, estado: 'PAGA' }]);
    void caixa;
  } finally { s.fechar(); }
});

// ---------- guardas ----------
test('guardas no instante do envio: nada sai (e nada é gravado) até a condição passar; depois sai só a etapa de hoje', async () => {
  const { s, db, dia, rodar, caixa, outbox, claudia, dono } = await cenario();
  try {
    const bloqueada = async (motivo) => { const r = await rodar(); assert.equal(r.enviadas.length, 0, motivo); assert.ok((r.bloqueadas[motivo] ?? 0) >= 1 || r.bloqueioGeral === motivo, `esperava ${motivo}: ${JSON.stringify(r.bloqueadas)} / ${r.bloqueioGeral}`); assert.equal(caixa().length, 0); assert.equal(outbox().length, 0); };
    dia('2026-12-07', '07:00');
    await bloqueada('FORA_DA_JANELA');
    dia('2026-12-07', '20:00');
    await bloqueada('FORA_DA_JANELA');
    dia('2026-12-07', '12:00');
    db.prepare('UPDATE whatsapp_conexoes SET ligado = 0 WHERE owner_id = ?').run(dono);
    await bloqueada('DESLIGADO');
    db.prepare('UPDATE whatsapp_conexoes SET ligado = 1 WHERE owner_id = ?').run(dono);
    db.prepare('UPDATE clientes SET opt_out_whatsapp = 1 WHERE id = ?').run(claudia.id);
    await bloqueada('OPT_OUT');
    db.prepare('UPDATE clientes SET opt_out_whatsapp = 0, notificacoes = 0 WHERE id = ?').run(claudia.id);
    await bloqueada('SEM_NOTIFICACOES'); // o automático nunca passa por cima (só o envio manual, com confirmação)
    db.prepare('UPDATE clientes SET notificacoes = 1, contato = NULL WHERE id = ?').run(claudia.id);
    await bloqueada('SEM_WHATSAPP');
  } finally { s.fechar(); }
});

test('guarda da empresa e liberação: sem nome da empresa nada sai; com tudo certo sai a etapa de hoje', async () => {
  const { s, db, dia, rodar, caixa, dono } = await cenario();
  try {
    dia('2026-12-09');
    db.prepare('UPDATE config_conta SET nome_empresa = NULL WHERE owner_id = ?').run(dono);
    const r = await rodar();
    assert.deepEqual([r.enviadas.length, r.bloqueadas.SEM_EMPRESA], [0, 1]);
    db.prepare("UPDATE config_conta SET nome_empresa = 'Academia Alfa' WHERE owner_id = ?").run(dono);
    const ok = await rodar();
    assert.deepEqual(ok.enviadas.map((e) => e.finalidade), ['dias_futuro_1'], 'só a etapa de hoje, não a do dia 07');
    assert.equal(caixa().length, 1);
  } finally { s.fechar(); }
});

test('ritmo por passada: rajada de no máximo 10 (balde de fichas); o resto sai nas passadas seguintes, sem repetir ninguém', async () => {
  const { s, admin, plano, dia, rodar, caixa } = await cenario();
  try {
    for (let i = 0; i < 31; i += 1) {
      const c = await criarCliente(admin, plano, { nome: `Cliente ${i}`, contato: `(11) 9${String(1000 + i).padStart(4, '0')}-${String(2000 + i).padStart(4, '0')}` });
      definirVencimento(s, c.id, '2026-12-10');
    }
    dia('2026-12-07');
    const a = await rodar();
    assert.equal(a.enviadas.length, 10);
    assert.ok(a.bloqueadas.RITMO >= 1);
    assert.ok(LIMITE_POR_EXECUCAO >= a.enviadas.length, 'o teto por passada continua existindo como segunda trava');
    clock.agora = new Date(clock.agora.getTime() + 2 * 60_000); // as fichas voltam com o tempo
    const b = await rodar();
    assert.equal(b.enviadas.length, 10);
    clock.agora = new Date(clock.agora.getTime() + 2 * 60_000);
    const c = await rodar();
    assert.equal(c.enviadas.length, 10);
    clock.agora = new Date(clock.agora.getTime() + 2 * 60_000);
    assert.equal((await rodar()).enviadas.length, 2, 'terminam os 32 (Cláudia + 31 novos)');
    clock.agora = new Date(clock.agora.getTime() + 2 * 60_000);
    assert.equal((await rodar()).enviadas.length, 0);
    const destinos = caixa().map((m) => m.para);
    assert.equal(new Set(destinos).size, destinos.length, 'ninguém recebeu duas vezes');
  } finally { s.fechar(); }
});

test('falha do provedor: tenta de novo nas passadas seguintes, desiste depois de 3 e não insiste; envio simultâneo não duplica', async () => {
  const { s, db, provedores, dia, rodar, caixa, outbox, regua, dono } = await cenario();
  try {
    dia('2026-12-07');
    const original = provedores.MOCK.enviarTexto;
    provedores.MOCK.enviarTexto = () => { throw new Error('caiu'); };
    for (let i = 1; i <= MAX_FALHAS; i += 1) {
      assert.equal((await rodar()).falhas, 1, `tentativa ${i}`);
      clock.agora = new Date(clock.agora.getTime() + 5 * 60_000); // espera do backoff (2, 4 min) passou
    }
    assert.equal((await rodar()).falhas, 0, 'desistiu');
    assert.deepEqual(outbox().map((x) => [x.estado, x.motivo]), Array(MAX_FALHAS).fill(['FALHOU', 'PROVEDOR']));
    assert.equal(caixa().length, 0);
    // a etapa seguinte (outro dia) é outra chave e sai normalmente quando o provedor volta
    provedores.MOCK.enviarTexto = original;
    dia('2026-12-09');
    // duas passadas ao mesmo tempo: a reserva da chave garante UM envio
    await Promise.all([regua.executar({ dono }), regua.executar({ dono })]);
    assert.equal(caixa().length, 1);
    assert.equal(outbox().filter((x) => x.estado === 'ENVIADA').length, 1);
    // reservas esquecidas (processo que caiu no meio) expiram e não bloqueiam nada
    db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, criada_em, vencimento_ref) SELECT ?, id, 'AVISO', 'dias_futuro_9', 'PENDENTE', '2026-12-09T00:00:00Z', '2026-12-10' FROM clientes LIMIT 1").run(dono);
    await rodar();
    assert.equal(db.prepare("SELECT motivo FROM mensagens_outbox WHERE finalidade = 'dias_futuro_9'").get().motivo, 'EXPIRADA');
  } finally { s.fechar(); }
});

test('desligar o interruptor (ou desconectar) cancela a fila pendente: CANCELADA_INTERRUPTOR', async () => {
  const { s, db, login, dono, claudia } = await cenario();
  try {
    const ins = () => db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, criada_em) VALUES (?, ?, 'AVISO', 'dias_futuro_3', 'PENDENTE', ?)").run(dono, claudia.id, clock.agora.toISOString());
    ins(); ins();
    const u = await login();
    await u('PUT', '/api/whatsapp/interruptor', { ligado: false });
    assert.deepEqual(db.prepare('SELECT estado, motivo FROM mensagens_outbox').all().map((x) => ({ ...x })), [{ estado: 'CANCELADA_INTERRUPTOR', motivo: 'INTERRUPTOR' }, { estado: 'CANCELADA_INTERRUPTOR', motivo: 'INTERRUPTOR' }]);
    ins();
    await u('POST', '/api/whatsapp/desconectar', {});
    assert.equal(db.prepare("SELECT COUNT(*) n FROM mensagens_outbox WHERE estado = 'PENDENTE'").get().n, 0);
  } finally { s.fechar(); }
});

// ---------- empresas, simulação, API e batimento ----------
test('por empresa: a passada de uma não toca a outra; "executar" e "simular" só enxergam a empresa da sessão', async () => {
  const { s, db, admin, outro, dia, regua, dono, caixa } = await cenario();
  try {
    // a outra empresa também tem serviço e WhatsApp
    await outro('PUT', '/api/config', { nomeEmpresa: 'Dentista Beta', whatsapp: '(11) 97777-6666' });
    const { qr } = (await outro('POST', '/api/whatsapp/parear', {})).corpo;
    await outro('POST', '/api/whatsapp/parear/simular-leitura', { qr });
    await outro('PUT', '/api/whatsapp/interruptor', { ligado: true });
    const planoB = await novoProduto(outro, { nome: 'Consulta', valorCentavos: 9000, diasValidade: 30 });
    const b = await criarCliente(outro, planoB, { nome: 'Dona Beta', contato: '(11) 95555-4444' });
    await outro('POST', `/api/clientes/${b.id}/contratacoes`, { ...YOGA, nomeServico: 'Aparelho' });
    const donoB = db.prepare("SELECT id FROM usuarios WHERE email = 'bia@b.com'").get().id;
    dia('2026-12-07');
    const a = await regua.executar({ dono });
    assert.deepEqual(Object.keys(a.porDono), [String(dono)]);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas WHERE owner_id = ?').get(donoB).n, 0, 'a passada de A não gerou nada para B');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM mensagens_outbox WHERE owner_id = ?').get(donoB).n, 0);
    const todas = await regua.executar({});
    assert.deepEqual(Object.keys(todas.porDono).sort(), [String(dono), String(donoB)].sort());
    const deB = db.prepare('SELECT texto, para FROM whatsapp_simulacao WHERE owner_id = ?').all(donoB);
    assert.equal(deB.length, 1);
    assert.match(deB[0].texto, /Dentista Beta/);
    assert.ok(!deB[0].texto.includes('Academia Alfa'), 'cada mensagem cita a empresa DONA da cobrança');
    assert.equal(caixa().every((m) => /Academia Alfa/.test(m.texto)), true);
    void admin;
  } finally { s.fechar(); }
});

test('API: simular mostra o que seria enviado SEM mudar nada; executar envia só desta empresa; operador 403', async () => {
  const { s, db, login, dia, outbox, caixa } = await cenario();
  try {
    dia('2026-12-07');
    const u = await login();
    const antes = db.prepare('SELECT COUNT(*) n FROM cobrancas').get().n;
    const sim = (await u('POST', '/api/automacao/simular', {})).corpo;
    assert.equal(sim.cobrancasACriar.length, 1, 'a cobrança que a passada criaria');
    assert.deepEqual([sim.ativadas, sim.geradas, sim.enviadas.length], [0, 0, 0]);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas').get().n, antes, 'simular não cria cobrança');
    assert.deepEqual([outbox().length, caixa().length], [0, 0]);
    const ex = (await u('POST', '/api/automacao/executar', {})).corpo;
    assert.deepEqual([ex.geradas, ex.enviadas.length, ex.enviadas[0].finalidade], [1, 1, 'dias_futuro_3']);
    const sim3 = (await u('POST', '/api/automacao/simular', {})).corpo;
    assert.deepEqual([sim3.planejadas.length, sim3.cobrancasACriar.length], [0, 0], 'o aviso de hoje já saiu: nada a fazer');
    // fora da janela: a simulação avisa, a execução não envia
    dia('2026-12-09', '22:00');
    const u2 = await login();
    const sim4 = (await u2('POST', '/api/automacao/simular', {})).corpo;
    assert.equal(sim4.bloqueioGeral, 'FORA_DA_JANELA');
    assert.equal(sim4.planejadas.length, 1, 'mostra o que sairia dentro da janela');
    assert.equal((await u2('POST', '/api/automacao/executar', {})).corpo.enviadas.length, 0);
    await u2('POST', '/api/equipe', { nome: 'Operador Um', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    for (const [m, c] of [['GET', '/api/automacao'], ['POST', '/api/automacao/simular'], ['POST', '/api/automacao/executar']]) assert.equal((await op(m, c, m === 'GET' ? undefined : {})).status, 403, c);
    const sem = await s.entrar('x@y.com', 'nada-nada-1');
    assert.equal((await sem('GET', '/api/automacao')).status, 401);
  } finally { s.fechar(); }
});

test('batimento: o worker registra a cada passada; a tela vê "ativa" só com batimento recente; erro vira registro e não derruba', async () => {
  const { s, db, provedores, cripto, login, regua } = await cenario();
  try {
    const linhas = [];
    const logger = criarLogger({ nivel: 'debug', escrever: (l) => linhas.push(l) });
    const status = async () => (await (await login())('GET', '/api/automacao')).corpo;
    assert.deepEqual([(await status()).ativa, (await status()).ultimaVerificacao, (await status()).ciclos], [false, null, 0]);
    const jobs = criarJobs({ privado: db, plataforma: s.plataforma, logger, relogio, regua });
    clock.agora = sp('2026-12-07');
    await jobs.reguaAgora();
    const a = await status();
    assert.deepEqual([a.ativa, a.ciclos, a.ultimoErro, a.janela], [true, 1, null, { inicio: 8, fim: 20 }]);
    assert.equal(a.ultimas24h.enviadas, 1);
    assert.equal(a.segundosDesdeVerificacao, 0);
    clock.agora = new Date(clock.agora.getTime() + 4 * 60 * 1000);
    assert.equal((await status()).ativa, false, 'sem batimento há 4 min = parada');
    // erro dentro da passada: registrado (sem dado de cliente), o batimento continua e o worker não cai
    const quebrada = { executar: async () => { throw new Error('banco indisponível'); } };
    const jobs2 = criarJobs({ privado: db, plataforma: s.plataforma, logger, relogio, regua: quebrada });
    await assert.doesNotReject(jobs2.reguaAgora());
    const b = await status();
    assert.deepEqual([b.ativa, b.ciclos, b.ultimoErro], [true, 2, 'banco indisponível']);
    // passadas sobrepostas: a segunda é ignorada enquanto a primeira roda
    let corridas = 0;
    const lenta = { executar: async () => { corridas += 1; await new Promise((r) => setTimeout(r, 30)); return { porDono: {}, geradas: 0, ativadas: 0 }; } };
    const jobs3 = criarJobs({ privado: db, plataforma: s.plataforma, logger, relogio, regua: lenta });
    await Promise.all([jobs3.reguaAgora(), jobs3.reguaAgora()]);
    assert.equal(corridas, 1);
    for (const l of linhas) assert.ok(!/Cláudia|91234|Academia/.test(JSON.stringify(l)), 'log só com números');
    void provedores; void cripto; void regua;
  } finally { s.fechar(); }
});
