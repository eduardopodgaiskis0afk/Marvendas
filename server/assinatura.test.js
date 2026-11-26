import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { alterarStatus } from './lib/contas.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarLogger } from './lib/logger.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { avaliarEnvio } from './lib/whatsapp/conexao.js';
import { criarJobs } from './jobs/index.js';
import { criarRegua } from './services/regua.js';
import { statusEfetivo, vagasRestantes } from './lib/assinatura.js';

// T18: limite de clientes e situação da assinatura, impostos DENTRO do privado.db (na instrução que grava), e acesso por situação:
// ATIVO e TEMPORARIO usam; PENDENTE e DESATIVADO só entram para renovar (nada é apagado, nenhuma outra rota responde, nada é enviado).
const clock = { agora: new Date('2026-12-08T15:00:00Z') };
const relogio = () => clock.agora;
const CSV = (n) => ['nome;whatsapp;plano;vencimento;notificacoes;telas;notas', ...Array.from({ length: n }, (_, i) => `Cliente ${i};(11) 9${String(3000 + i).padStart(4, '0')}-${String(4000 + i).padStart(4, '0')};Mensal;;sim;;`)].join('\n');

async function cenario({ limite = null } = {}) {
  clock.agora = new Date('2026-12-08T15:00:00Z');
  const db = abrirBanco(':memory:');
  const provedores = { MOCK: criarMockProvider({ db, relogio }) };
  const s = await subir(relogio, { db, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const outro = await s.novoUsuario('bia@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 3000, diasValidade: 30 });
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  const donoB = db.prepare("SELECT id FROM usuarios WHERE email = 'bia@b.com'").get().id;
  const definirLimite = (d, l) => s.plataforma.prepare('UPDATE uso_conta SET limite = ? WHERE conta_id = ?').run(l, d);
  if (limite !== null) definirLimite(dono, limite);
  const status = (d, para, extra = {}) => alterarStatus(s.plataforma, { contaId: d, para, motivo: 'teste', agora: clock.agora, ...extra });
  return { s, db, provedores, admin, outro, plano, dono, donoB, definirLimite, status };
}
const novo = (u, plano, i) => u('POST', '/api/clientes', { nome: `Cli ${i}`, produtoId: plano.id, contato: `(11) 9${String(1000 + i).padStart(4, '0')}-${String(2000 + i).padStart(4, '0')}` });
const vivos = (db, dono) => db.prepare('SELECT COUNT(*) n FROM clientes WHERE owner_id = ? AND excluido_em IS NULL').get(dono).n;

test('limite: cadastro recusa no limite com mensagem clara; excluir libera; outra empresa não é afetada', async () => {
  const { s, admin, outro, plano, definirLimite, dono } = await cenario({ limite: 3 });
  try {
    const planoB = await novoProduto(outro, { nome: 'Outro' });
    const ids = [];
    for (let i = 0; i < 3; i += 1) { const r = await novo(admin, plano, i); assert.equal(r.status, 201); ids.push(r.corpo.id); }
    const r = await novo(admin, plano, 9);
    assert.equal(r.status, 409);
    assert.deepEqual([r.corpo.codigo, r.corpo.limite, r.corpo.emUso], ['LIMITE_CLIENTES', 3, 3]);
    assert.match(r.corpo.erro, /Limite de clientes atingido \(3 de 3\)/);
    // a outra empresa (sem limite) cadastra à vontade
    for (let i = 0; i < 5; i += 1) assert.equal((await novo(outro, planoB, i)).status, 201);
    // excluir libera uma vaga
    assert.equal((await admin('DELETE', `/api/clientes/${ids[0]}`)).status, 204);
    assert.equal((await novo(admin, plano, 10)).status, 201);
    assert.equal((await novo(admin, plano, 11)).status, 409);
    // aumentar o limite (feito pelo Super ADM na plataforma) vale na próxima requisição
    definirLimite(dono, 4);
    assert.equal((await novo(admin, plano, 12)).status, 201);
    // limite zero e sem limite (null)
    definirLimite(dono, 0);
    assert.equal((await novo(admin, plano, 13)).status, 409);
    definirLimite(dono, null);
    assert.equal((await novo(admin, plano, 14)).status, 201);
  } finally { s.fechar(); }
});

test('atomicidade: 20 cadastros simultâneos com UMA vaga sobrando resultam em exatamente 1 sucesso', async () => {
  const { s, db, admin, plano, dono } = await cenario({ limite: 5 });
  try {
    for (let i = 0; i < 4; i += 1) assert.equal((await novo(admin, plano, i)).status, 201);
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => novo(admin, plano, 100 + i)));
    const codigos = rs.map((r) => r.status).sort();
    assert.deepEqual([codigos.filter((c) => c === 201).length, codigos.filter((c) => c === 409).length], [1, 19]);
    assert.equal(vivos(db, dono), 5, 'nunca passa do limite');
  } finally { s.fechar(); }
});

test('banco: o gatilho vale para qualquer caminho (SQL direto, restauração de cliente excluído)', async () => {
  const { s, db, admin, plano, dono } = await cenario({ limite: 2 });
  try {
    const a = (await novo(admin, plano, 1)).corpo;
    await novo(admin, plano, 2);
    await admin('GET', '/api/conta'); // sincroniza a cópia local
    assert.throws(() => db.prepare("INSERT INTO clientes (owner_id, nome, produto_id, vencimento) VALUES (?, 'X', ?, '2027-01-01')").run(dono, plano.id), /limite de clientes/);
    // excluído (por fora do limite) não pode ser restaurado se estourar
    await admin('DELETE', `/api/clientes/${a.id}`);
    await novo(admin, plano, 3);
    assert.throws(() => db.prepare('UPDATE clientes SET excluido_em = NULL WHERE id = ?').run(a.id), /limite de clientes/);
    assert.equal(vivos(db, dono), 2);
    // inserir um cliente JÁ excluído (sem ocupar vaga) é permitido
    db.prepare("INSERT INTO clientes (owner_id, nome, produto_id, vencimento, excluido_em) VALUES (?, 'Velho', ?, '2027-01-01', CURRENT_TIMESTAMP)").run(dono, plano.id);
  } finally { s.fechar(); }
});

test('importação: tudo ou nada pelo limite; prévia mostra as vagas; dentro do limite importa', async () => {
  const { s, db, admin, plano, dono, definirLimite } = await cenario({ limite: 5 });
  try {
    void plano;
    await novo(admin, plano, 0); await novo(admin, plano, 1);
    const previa = await admin('POST', '/api/clientes/importar', { csv: CSV(4) });
    assert.equal(previa.status, 200);
    assert.equal(previa.corpo.vagas, 3);
    assert.equal(previa.corpo.validos, 4);
    const grande = await admin('POST', '/api/clientes/importar', { csv: CSV(4), confirmar: true });
    assert.equal(grande.status, 409);
    assert.deepEqual([grande.corpo.codigo, grande.corpo.vagas, grande.corpo.validos], ['LIMITE_CLIENTES', 3, 4]);
    assert.equal(vivos(db, dono), 2, 'nada foi importado');
    const ok = await admin('POST', '/api/clientes/importar', { csv: CSV(3), confirmar: true });
    assert.deepEqual([ok.status, ok.corpo.importados], [200, 3]);
    assert.equal(vivos(db, dono), 5);
    definirLimite(dono, null);
    assert.equal((await admin('POST', '/api/clientes/importar', { csv: CSV(1).replace('Cliente 0', 'Outro').replace(/\(11\) 9\d{4}-\d{4}/, '(11) 98888-0000'), confirmar: true })).corpo.importados, 1);
  } finally { s.fechar(); }
});

test('situação da conta: GET /api/conta mostra status e uso; DESATIVADO e PENDENTE só entram para renovar, sem apagar nada', async () => {
  const { s, db, admin, plano, dono, status, definirLimite } = await cenario({ limite: 10 });
  try {
    const c = await novo(admin, plano, 1);
    assert.deepEqual((await admin('GET', '/api/conta')).corpo, { status: 'ATIVO', ativa: true, temporarioAte: null, planoNome: null, venceEm: null, uso: { clientes: 1, limite: 10 } });
    status(dono, 'DESATIVADO');
    const bloqueado = await admin('GET', '/api/clientes');
    assert.deepEqual([bloqueado.status, bloqueado.corpo.codigo, bloqueado.corpo.status], [402, 'ASSINATURA_INATIVA', 'DESATIVADO']);
    for (const [m, cam, corpo] of [['GET', '/api/produtos'], ['POST', '/api/clientes', { nome: 'X', produtoId: plano.id }], ['GET', '/api/dashboard'], ['POST', '/api/whatsapp/parear', {}], ['POST', '/api/automacao/executar', {}], ['GET', '/api/templates'], ['POST', `/api/clientes/${c.corpo.id}/mensagens`, { finalidade: 'cobranca_manual', texto: 'x' }]]) {
      assert.equal((await admin(m, cam, corpo)).status, 402, `${m} ${cam}`);
    }
    // o que continua liberado: quem sou eu, a situação da conta, sair e trocar a senha
    assert.equal((await admin('GET', '/api/me')).status, 200);
    const info = (await admin('GET', '/api/conta')).corpo;
    assert.deepEqual([info.status, info.ativa], ['DESATIVADO', false]);
    assert.equal((await admin('POST', '/api/login', { email: 'ana@b.com', senha: '12345678' })).status, 200, 'o login continua valendo');
    // nada foi apagado e o cadastro direto no banco também é recusado
    assert.equal(vivos(db, dono), 1);
    assert.throws(() => db.prepare("INSERT INTO clientes (owner_id, nome, produto_id, vencimento) VALUES (?, 'X', ?, '2027-01-01')").run(dono, plano.id), /assinatura inativa/);
    // reativa: tudo volta, com os dados de antes
    status(dono, 'ATIVO');
    assert.equal((await admin('GET', '/api/clientes')).corpo.length, 1);
    // outra empresa nunca foi afetada
    // PENDENTE (aguardando pagamento) também só renova — só nasce assim por fora (conta nova da venda automática)
    s.plataforma.exec('DROP TRIGGER contas_transicao'); // só para simular a conta nova da venda automática, que nasce PENDENTE
    s.plataforma.prepare("UPDATE contas SET status = 'PENDENTE' WHERE id = ?").run(dono);
    assert.equal((await admin('GET', '/api/clientes')).status, 402);
    assert.equal((await admin('GET', '/api/conta')).corpo.status, 'PENDENTE');
    s.plataforma.prepare("UPDATE contas SET status = 'ATIVO' WHERE id = ?").run(dono);
    void definirLimite;
  } finally { s.fechar(); }
});

test('desativar uma conta não afeta as outras; o operador da conta desativada também só renova', async () => {
  const { s, admin, outro, dono, status } = await cenario();
  try {
    await admin('POST', '/api/equipe', { nome: 'Operador Um', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await op('GET', '/api/clientes')).status, 200);
    status(dono, 'DESATIVADO');
    assert.equal((await op('GET', '/api/clientes')).status, 402);
    assert.equal((await op('GET', '/api/conta')).corpo.ativa, false);
    assert.equal((await outro('GET', '/api/clientes')).status, 200);
    assert.equal((await outro('GET', '/api/conta')).corpo.status, 'ATIVO');
  } finally { s.fechar(); }
});

test('TEMPORARIO usa normalmente até o fim e vira DESATIVADO sozinho (a conta já é tratada como desativada mesmo antes do job)', async () => {
  const { s, db, admin, plano, dono, status } = await cenario();
  try {
    await novo(admin, plano, 1);
    status(dono, 'DESATIVADO');
    status(dono, 'TEMPORARIO', { ate: '2026-12-10T12:00:00Z' });
    const t = (await admin('GET', '/api/conta')).corpo;
    assert.deepEqual([t.status, t.ativa, t.temporarioAte], ['TEMPORARIO', true, '2026-12-10T12:00:00.000Z']);
    assert.equal((await novo(admin, plano, 2)).status, 201, 'em acesso temporário se usa normalmente');
    // passou do fim: mesmo ANTES do job, o acesso já é bloqueado
    clock.agora = new Date('2026-12-10T12:00:01Z');
    const login = await s.entrar('ana@b.com', '12345678');
    assert.equal((await login('GET', '/api/clientes')).status, 402);
    assert.equal((await login('GET', '/api/conta')).corpo.status, 'DESATIVADO');
    assert.equal(statusEfetivo({ status: 'TEMPORARIO', temporario_ate: '2026-12-10T12:00:00.000Z' }, clock.agora), 'DESATIVADO');
    // o job de expiração grava DESATIVADO na plataforma, sincroniza a cópia e registra só números
    const linhas = [];
    const jobs = criarJobs({ privado: db, plataforma: s.plataforma, logger: criarLogger({ nivel: 'debug', escrever: (l) => linhas.push(l) }), relogio });
    assert.equal(jobs.assinaturasAgora(), 1);
    assert.equal(s.plataforma.prepare('SELECT status FROM contas WHERE id = ?').get(dono).status, 'DESATIVADO');
    assert.equal(db.prepare('SELECT status FROM assinatura_local WHERE owner_id = ?').get(dono).status, 'DESATIVADO');
    assert.equal(jobs.assinaturasAgora(), 0, 'idempotente');
    assert.equal(vivos(db, dono), 2, 'nada apagado');
    assert.ok(linhas.some((l) => /acesso_temporario_expirou/.test(l)));
  } finally { s.fechar(); }
});

test('desativado: sem WhatsApp nem automação — nada é enviado e nenhuma cobrança é criada', async () => {
  const { s, db, provedores, admin, plano, dono, status } = await cenario();
  try {
    const cripto = criarCripto(chavesDoAmbiente());
    await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777' });
    const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
    await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    const c = await criarCliente(admin, plano, { nome: 'Cláudia', contato: '(11) 91234-5678' });
    await admin('POST', `/api/clientes/${c.id}/contratacoes`, { nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10 });
    assert.equal(avaliarEnvio(db, provedores, dono).ok, true);
    status(dono, 'DESATIVADO');
    await s.entrar('ana@b.com', '12345678').then((u) => u('GET', '/api/conta')); // sincroniza a cópia local
    assert.deepEqual(avaliarEnvio(db, provedores, dono), { ok: false, motivo: 'ASSINATURA_INATIVA' });
    const regua = criarRegua(db, { provedores, cripto, relogio });
    clock.agora = new Date('2026-12-09T15:00:00Z');
    const r = await regua.executar({});
    assert.equal(r.geradas, 0, 'não cria cobrança');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM whatsapp_simulacao').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM mensagens_outbox').get().n, 0);
    // reativada, a régua retoma
    status(dono, 'ATIVO');
    await s.entrar('ana@b.com', '12345678').then((u) => u('GET', '/api/conta'));
    const r2 = await regua.executar({});
    assert.ok(r2.geradas >= 1);
  } finally { s.fechar(); }
});

test('contadores: a plataforma só recebe números; a cópia local só tem status, data e limite', async () => {
  const { s, db, admin, plano, dono } = await cenario({ limite: 10 });
  try {
    await novo(admin, plano, 1);
    await admin('GET', '/api/conta');
    const uso = s.plataforma.prepare('SELECT * FROM uso_conta WHERE conta_id = ?').get(dono);
    assert.deepEqual([uso.clientes_em_uso, uso.limite, typeof uso.clientes_em_uso], [1, 10, 'number']);
    const colunas = db.prepare("SELECT name FROM pragma_table_info('assinatura_local')").all().map((c) => c.name).sort();
    assert.deepEqual(colunas, ['limite', 'owner_id', 'sincronizado_em', 'status', 'temporario_ate']);
    assert.equal(vagasRestantes(db, dono), 9);
    assert.equal(vagasRestantes(db, 999999), null);
  } finally { s.fechar(); }
});
