import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { MIGRACOES } from './bancos.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarJobs } from './jobs/index.js';
import { bloquearConta, definirPausaGlobal, desbloquearConta, protegerProvedores } from './lib/whatsapp-bloqueio.js';
import { SENHA, subirAdm } from './adm/teste-util.js';

// O3: bloqueio emergencial do WhatsApp. Empresa: botão que desliga e desconecta na hora. Super ADM: bloquear uma conta (sem ver
// conteúdo) e pausa GERAL. A guarda fica colada aos provedores (api-app e worker): nenhum envio a contorna.
const AGORA = new Date('2026-12-07T15:00:00Z');
const silencioso = { info() {}, warn() {}, erro() {} };

async function cenario() {
  const db = abrirBanco(':memory:');
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  const mock = criarMockProvider({ db, relogio: () => AGORA });
  const chamadas = { desconectar: 0, enviar: 0 };
  // provedor de teste com "sair" no provedor (o mock não tem): conta as chamadas
  const espiao = { ...mock, desconectar: async () => { chamadas.desconectar += 1; return true; }, enviarTexto: async (a) => { chamadas.enviar += 1; return mock.enviarTexto(a); } };
  const s = await subir(() => AGORA, { db, plataforma, provedoresWhatsapp: { MOCK: espiao } });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  if (!plataforma.prepare('SELECT 1 FROM contas WHERE id = ?').get(dono)) plataforma.prepare("INSERT INTO contas (id, nome, criada_em) VALUES (?, 'Academia Alfa', ?)").run(dono, AGORA.toISOString());
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777' });
  const conectarELigar = async () => {
    const { qr } = (await admin('POST', '/api/whatsapp/parear')).corpo;
    assert.equal((await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr })).corpo.estado, 'CONECTADO');
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).status, 200);
  };
  const linha = () => db.prepare('SELECT * FROM whatsapp_conexoes WHERE owner_id = ?').get(dono);
  const pendente = async () => {
    const cli = await criarCliente(admin, await novoProduto(admin), { whatsapp: '(11) 97777-6666' });
    db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, criada_em) VALUES (?, ?, 'MANUAL', 'COBRANCA_MANUAL', 'PENDENTE', ?)").run(dono, cli.id, AGORA.toISOString());
  };
  return { db, plataforma, s, admin, dono, chamadas, espiao, conectarELigar, linha, pendente, fechar: () => s.fechar() };
}

test('O3 empresa: o botão de emergência desliga, cancela a fila e desconecta na hora (e fica auditado como metadado)', async () => {
  const c = await cenario();
  try {
    await c.conectarELigar();
    await c.pendente();
    assert.equal(c.db.prepare("SELECT count(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'PENDENTE'").get(c.dono).n, 1);
    const r = await c.admin('POST', '/api/whatsapp/emergencia', {});
    assert.equal(r.status, 200);
    assert.equal(r.corpo.estado, 'DESCONECTADO');
    assert.equal(r.corpo.ligado, false);
    assert.equal(r.corpo.numero, null);
    assert.equal(c.chamadas.desconectar, 1, 'logout no provedor');
    assert.equal(c.db.prepare("SELECT count(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'PENDENTE'").get(c.dono).n, 0, 'fila pendente cancelada');
    const a = c.plataforma.prepare("SELECT ator, conta_id, detalhe FROM audit_log WHERE acao = 'whatsapp_emergencia_empresa'").get();
    assert.deepEqual([a.ator, a.conta_id], ['sistema', c.dono]);
    // sempre permitido, mesmo já desligado
    assert.equal((await c.admin('POST', '/api/whatsapp/emergencia', {})).status, 200);
  } finally { c.fechar(); }
});

test('O3 Super ADM: conta bloqueada = zero envios em todas as portas; não conecta nem liga; desbloquear volta ao normal', async () => {
  const c = await cenario();
  try {
    await c.conectarELigar();
    assert.deepEqual((await c.admin('POST', '/api/whatsapp/teste', {})).corpo, { ok: true });
    const antes = c.chamadas.enviar;

    bloquearConta(c.plataforma, { contaId: c.dono, motivo: 'Denúncia de spam em análise', agora: AGORA });
    const t = await c.admin('POST', '/api/whatsapp/teste', {});
    assert.equal(t.status, 409);
    assert.equal(t.corpo.codigo, 'BLOQUEADO_PLATAFORMA');
    assert.equal(c.chamadas.enviar, antes, 'nada chegou ao provedor');
    const e = (await c.admin('GET', '/api/whatsapp')).corpo;
    assert.equal(e.bloqueio.contaBloqueada.motivo, 'Denúncia de spam em análise');

    // desliga e tenta religar / reconectar
    await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: false });
    assert.equal((await c.admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).corpo.codigo, 'BLOQUEADO_PLATAFORMA');
    await c.admin('POST', '/api/whatsapp/desconectar', {});
    assert.equal((await c.admin('POST', '/api/whatsapp/parear', {})).corpo.codigo, 'BLOQUEADO_PLATAFORMA');

    desbloquearConta(c.plataforma, { contaId: c.dono, motivo: 'Análise concluída', agora: AGORA });
    assert.equal((await c.admin('POST', '/api/whatsapp/parear', {})).status, 200);
    const acoes = c.plataforma.prepare("SELECT acao FROM audit_log WHERE conta_id = ? AND ator = 'super_adm' ORDER BY id").all(c.dono).map((x) => x.acao);
    assert.deepEqual(acoes, ['whatsapp_conta_bloqueada', 'whatsapp_conta_desbloqueada']);
  } finally { c.fechar(); }
});

test('O3 Super ADM: a pausa geral para os envios de TODAS as contas sem desconectar ninguém', async () => {
  const c = await cenario();
  try {
    await c.conectarELigar();
    definirPausaGlobal(c.plataforma, { ativa: true, motivo: 'Instabilidade no provedor', agora: AGORA });
    const t = await c.admin('POST', '/api/whatsapp/teste', {});
    assert.equal(t.corpo.codigo, 'PAUSA_GLOBAL');
    const e = (await c.admin('GET', '/api/whatsapp')).corpo;
    assert.equal(e.estado, 'CONECTADO', 'continua conectado');
    assert.equal(e.bloqueio.pausaGlobal.motivo, 'Instabilidade no provedor');
    assert.throws(() => definirPausaGlobal(c.plataforma, { ativa: true, motivo: 'de novo', agora: AGORA }), /já está ativa/);
    definirPausaGlobal(c.plataforma, { ativa: false, motivo: 'Normalizado', agora: AGORA });
    assert.deepEqual((await c.admin('POST', '/api/whatsapp/teste', {})).corpo, { ok: true });
  } finally { c.fechar(); }
});

test('O3: a guarda também vale direto no provedor (defesa em profundidade) e não aparece na lista de provedores', async () => {
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  plataforma.prepare("INSERT INTO contas (id, nome, criada_em) VALUES (7, 'X', ?)").run(AGORA.toISOString());
  let enviou = 0;
  const p = protegerProvedores({ MOCK: { id: 'MOCK', rotulo: 'x', riscoBanimento: false, iniciarPareamento() {}, enviarTexto: async () => { enviou += 1; return { ok: true }; } } }, plataforma);
  assert.deepEqual(Object.keys(p), ['MOCK']);
  assert.deepEqual(await p.MOCK.enviarTexto({ dono: 7, para: '+5511999998888', texto: 'oi' }), { ok: true });
  bloquearConta(plataforma, { contaId: 7, motivo: 'teste', agora: AGORA });
  assert.deepEqual(await p.MOCK.enviarTexto({ dono: 7, para: '+5511999998888', texto: 'oi' }), { ok: false, motivo: 'BLOQUEADO_PLATAFORMA' });
  assert.equal(enviou, 1);
  assert.throws(() => bloquearConta(plataforma, { contaId: 7, motivo: 'de novo', agora: AGORA }), /já está bloqueado/);
  assert.throws(() => bloquearConta(plataforma, { contaId: 99, motivo: 'motivo ok', agora: AGORA }), /não encontrada/);
  assert.throws(() => desbloquearConta(plataforma, { contaId: 7, motivo: 'x', agora: AGORA }), /motivo/);
});

test('O3 worker: aplica o bloqueio uma vez — desliga, cancela a fila e desconecta o número', async () => {
  const c = await cenario();
  try {
    await c.conectarELigar();
    await c.pendente();
    const provedoresWhatsapp = protegerProvedores({ MOCK: c.espiao }, c.plataforma);
    const jobs = criarJobs({ privado: c.db, plataforma: c.plataforma, logger: silencioso, relogio: () => AGORA, provedoresWhatsapp });
    assert.equal(await jobs.bloqueiosAgora(), 0);
    bloquearConta(c.plataforma, { contaId: c.dono, motivo: 'Uso indevido', agora: AGORA });
    assert.equal(await jobs.bloqueiosAgora(), 1);
    assert.deepEqual([c.linha().estado, c.linha().ligado, c.linha().numero], ['DESCONECTADO', 0, null]);
    assert.equal(c.chamadas.desconectar, 1);
    assert.equal(c.db.prepare("SELECT count(*) AS n FROM mensagens_outbox WHERE owner_id = ? AND estado = 'PENDENTE'").get(c.dono).n, 0, 'fila cancelada');
    assert.ok(c.plataforma.prepare('SELECT aplicado_em FROM whatsapp_bloqueios WHERE conta_id = ?').get(c.dono).aplicado_em);
    assert.ok(c.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'whatsapp_bloqueio_aplicado' AND ator = 'sistema'").get());
    assert.equal(await jobs.bloqueiosAgora(), 0, 'não repete');
    assert.equal(c.chamadas.desconectar, 1);
  } finally { c.fechar(); }
});

test('O3 rotas do Super ADM: sessão + senha + código + motivo; auditado; só metadados', async () => {
  const s = await subirAdm({});
  try {
    s.plataforma.prepare("INSERT INTO contas (id, nome, criada_em) VALUES (42, 'Academia Beta', ?)").run(AGORA.toISOString());
    const { cliente: c } = await s.entrar();
    const livre = () => s.adm.exec('DELETE FROM adm_tentativas');
    const confirma = (extra = {}) => { s.avancar(31_000); return { senha: SENHA, codigo: s.codigo(), ...extra }; };
    assert.equal((await s.novoCliente()('GET', '/api/adm/whatsapp-controle')).status, 401);
    assert.deepEqual((await c('GET', '/api/adm/whatsapp-controle')).corpo, { pausaGlobal: null, bloqueios: [] });

    assert.equal((await c('POST', '/api/adm/whatsapp-controle/contas/42/bloquear', { motivo: 'Spam' })).status, 401, 'sem senha e código');
    livre();
    const semMotivo = await c('POST', '/api/adm/whatsapp-controle/contas/42/bloquear', confirma());
    assert.equal(semMotivo.status, 400);
    livre();
    const b = await c('POST', '/api/adm/whatsapp-controle/contas/42/bloquear', confirma({ motivo: 'Denúncias de spam' }));
    assert.equal(b.status, 200, JSON.stringify(b.corpo));
    assert.deepEqual(b.corpo.bloqueios.map((x) => [x.contaId, x.nome, x.motivo, x.aplicadoEm]), [[42, 'Academia Beta', 'Denúncias de spam', null]]);
    assert.ok(s.adm.prepare("SELECT 1 FROM adm_eventos_seguranca WHERE tipo = 'whatsapp_conta_bloqueada'").get());

    livre();
    const p = await c('POST', '/api/adm/whatsapp-controle/pausa-global', confirma({ ativa: true, motivo: 'Manutenção do provedor' }));
    assert.equal(p.corpo.pausaGlobal.motivo, 'Manutenção do provedor');
    livre();
    assert.equal((await c('POST', '/api/adm/whatsapp-controle/pausa-global', confirma({ ativa: false, motivo: 'Concluída' }))).corpo.pausaGlobal, null);
    livre();
    assert.equal((await c('POST', '/api/adm/whatsapp-controle/contas/42/desbloquear', confirma({ motivo: 'Resolvido' }))).corpo.bloqueios.length, 0);
    const acoes = s.plataforma.prepare("SELECT acao FROM audit_log WHERE ator = 'super_adm' ORDER BY id").all().map((x) => x.acao);
    assert.deepEqual(acoes, ['whatsapp_conta_bloqueada', 'whatsapp_pausa_global_ligada', 'whatsapp_pausa_global_desligada', 'whatsapp_conta_desbloqueada']);
  } finally { s.fechar(); }
});
