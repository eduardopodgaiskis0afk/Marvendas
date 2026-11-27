import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { MIGRACOES } from './bancos.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { pendenciasDoEstado, publicarEstadoDasContas } from './lib/estado-sistema.js';
import { estadoDaPlataforma } from './lib/estado-plataforma.js';
import { SENHA, subirAdm } from './adm/teste-util.js';

// O7: estado real do sistema. Empresa: banco, WhatsApp, automação, pagamento, mensagens e pendências. Super ADM: só metadados e
// números por conta (publicados pelo worker), batimento do worker, Evolution global e pausa geral.
const AGORA = new Date('2026-12-07T15:00:00Z');
const relogio = () => AGORA;
const codigos = (l) => l.map((p) => p.codigo);

const base = (extra = {}) => ({
  empresa: { nome: 'Academia', whatsapp: true },
  pagamento: { metodo: 'MANUAL', pronto: true },
  whatsapp: { configurado: true, conectado: true, ligado: true, precisaCiencia: false, quedaEm: null, filaPausada: false, bloqueio: { contaBloqueada: null, pausaGlobal: null } },
  automacao: { ativa: true, ultimaVerificacao: AGORA.toISOString() },
  mensagens: { falhas24h: 0, agendadasComProblema: 0 },
  ...extra,
});

test('O7 pendências: tudo certo = nenhuma; cada problema real vira uma pendência com onde resolver', () => {
  assert.deepEqual(pendenciasDoEstado(base()), []);
  assert.deepEqual(codigos(pendenciasDoEstado(base({ empresa: { nome: null, whatsapp: false } }))), ['SEM_NOME_EMPRESA', 'SEM_WHATSAPP_EMPRESA']);
  assert.deepEqual(codigos(pendenciasDoEstado(base({ whatsapp: { ...base().whatsapp, configurado: false, conectado: false } }))), ['WHATSAPP_NAO_CONFIGURADO']);
  assert.deepEqual(codigos(pendenciasDoEstado(base({ whatsapp: { ...base().whatsapp, conectado: false, quedaEm: 'x' } }))), ['WHATSAPP_DESCONECTADO']);
  assert.deepEqual(codigos(pendenciasDoEstado(base({ whatsapp: { ...base().whatsapp, ligado: false, precisaCiencia: true } }))), ['SEM_CIENCIA', 'ENVIOS_DESLIGADOS']);
  assert.deepEqual(codigos(pendenciasDoEstado(base({ automacao: { ativa: false, ultimaVerificacao: null } }))), ['AUTOMACAO_PARADA']);
  assert.deepEqual(codigos(pendenciasDoEstado(base({ mensagens: { falhas24h: 2, agendadasComProblema: 1 } }))), ['FALHAS_RECENTES', 'AGENDADAS_COM_PROBLEMA']);
  const bl = pendenciasDoEstado(base({ whatsapp: { ...base().whatsapp, bloqueio: { contaBloqueada: { motivo: 'Spam' }, pausaGlobal: null } } }));
  assert.match(bl[0].texto, /Motivo: Spam/);
  assert.equal(pendenciasDoEstado(base({ pagamento: { metodo: 'AUTOMATICO', pronto: false } }))[0].codigo, 'PAGAMENTO_NAO_PRONTO');
});

test('O7 empresa: /api/estado mostra o estado real e as pendências; só o admin; nada de dado pessoal', async () => {
  const s = await subir(relogio, { simulacaoWhatsapp: false });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    let e = (await admin('GET', '/api/estado')).corpo;
    assert.equal(e.banco.ok, true);
    assert.deepEqual([e.whatsapp.configurado, e.automacao.ativa, e.pagamento.pronto], [false, false, false]);
    assert.ok(['SEM_NOME_EMPRESA', 'PAGAMENTO_NAO_PRONTO', 'WHATSAPP_NAO_CONFIGURADO', 'AUTOMACAO_PARADA'].every((c) => codigos(e.pendencias).includes(c)), JSON.stringify(codigos(e.pendencias)));

    await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
    const cli = await criarCliente(admin, await novoProduto(admin), { nome: 'Bia Souza', contato: '(11) 97777-6666' });
    s.db.prepare("INSERT INTO automacao_heartbeat (id, em, duracao_ms, ciclos) VALUES (1, ?, 10, 1) ON CONFLICT(id) DO UPDATE SET em = excluded.em").run(new Date(AGORA.getTime() - 60_000).toISOString());
    const dono = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    s.db.prepare("INSERT INTO mensagens_outbox (owner_id, cliente_id, tipo, finalidade, estado, motivo, criada_em) VALUES (?, ?, 'MANUAL', 'cobranca_manual', 'FALHOU', 'PROVEDOR', ?)").run(dono, cli.id, AGORA.toISOString());
    e = (await admin('GET', '/api/estado')).corpo;
    assert.deepEqual([e.automacao.ativa, e.automacao.segundosDesdeVerificacao, e.pagamento.pronto, e.mensagens.falhas24h], [true, 60, true, 1]);
    assert.ok(!codigos(e.pendencias).includes('SEM_NOME_EMPRESA') && codigos(e.pendencias).includes('FALHAS_RECENTES'));
    const tudo = JSON.stringify(e);
    assert.ok(!tudo.includes('Bia') && !tudo.includes('97777') && !tudo.includes('98888') && !tudo.includes('alfa@pix'), 'só situações e contadores');

    assert.equal((await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' })).status, 201);
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    assert.equal((await op('GET', '/api/estado')).status, 403);
  } finally { s.fechar(); }
});

test('O7 worker → Super ADM: publica WhatsApp conectado, pagamento e contadores por conta; o Super ADM vê só isso', async () => {
  const privado = abrirBanco(':memory:');
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  const s = await subir(relogio, { db: privado, plataforma, provedoresWhatsapp: { MOCK: criarMockProvider({ db: privado, relogio }) } });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const dono = privado.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', chavePix: 'alfa@pix.com' });
    await criarCliente(admin, await novoProduto(admin), { nome: 'Bia Souza', contato: '(11) 97777-6666' });
    const { qr } = (await admin('POST', '/api/whatsapp/parear')).corpo;
    await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });

    assert.equal(estadoDaPlataforma(plataforma, AGORA).worker.ativo, false, 'sem batimento: worker parado');
    publicarEstadoDasContas(privado, plataforma, { agora: AGORA, provedores: { MOCK: {} } });
    const e = estadoDaPlataforma(plataforma, new Date(AGORA.getTime() + 30_000));
    assert.deepEqual([e.worker.ativo, e.worker.segundosDesdeSinal], [true, 30]);
    const conta = e.contas.find((c) => c.id === dono);
    assert.deepEqual([conta.whatsappConectado, conta.pagamentoConfigurado, conta.whatsappBloqueado], [true, true, false]);
    assert.deepEqual(conta.envios && [conta.envios.enviadas24h, conta.envios.falhas24h, conta.envios.agendadas], [0, 0, 0]);
    assert.equal(e.resumo.comWhatsapp, 1);
    assert.ok(!JSON.stringify(e).includes('Bia') && !JSON.stringify(e).includes('97777') && !JSON.stringify(e).includes('alfa@pix'));
    assert.equal(estadoDaPlataforma(plataforma, new Date(AGORA.getTime() + 10 * 60_000)).worker.ativo, false, 'sinal velho: parado');
  } finally { s.fechar(); }
});

test('O7 rota do Super ADM: exige sessão; devolve o estado da plataforma', async () => {
  const s = await subirAdm({});
  try {
    s.plataforma.prepare("INSERT INTO contas (id, nome, criada_em) VALUES (42, 'Academia Beta', ?)").run(AGORA.toISOString());
    assert.equal((await s.novoCliente()('GET', '/api/adm/estado')).status, 401);
    const { cliente: c } = await s.entrar();
    const r = await c('GET', '/api/adm/estado');
    assert.equal(r.status, 200);
    assert.deepEqual([r.corpo.resumo.contas, r.corpo.evolution.estado, r.corpo.pausaGlobal], [1, 'NAO_CONFIGURADO', null]);
    assert.equal(r.corpo.contas[0].envios, null, 'sem publicação do worker: sem números inventados');
    assert.ok(SENHA);
  } finally { s.fechar(); }
});
