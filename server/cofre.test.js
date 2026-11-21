import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCofre } from './lib/cofre.js';
import { criarCripto } from './lib/cripto.js';
import { carregarChaveCofre } from './lib/cofre.js';

// Cofre de credenciais (T16): WRITE-ONLY. O segredo entra, é cifrado com a chave PRÓPRIA do cofre (AAD = conta+tipo)
// e só sai para dentro de um callback do servidor (usar). Nenhuma rota, log ou exportação o devolve.
const SEGREDO = 'tok_live_SEGREDO-MUITO-SECRETO-123456';
const SEGREDO2 = 'tok_live_OUTRO-SEGREDO-ABCDEFG-9999';
const SENHA = '12345678';

const chaveAleatoria = (n) => Buffer.alloc(32, n).toString('base64');

async function cenario(opcoes = {}) {
  const s = await subir(undefined, opcoes);
  const admin = await s.novoUsuario('ana@b.com');
  const conta = s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('ana@b.com').id;
  return { s, admin, conta };
}
const todasAsLinhas = (db) => JSON.stringify(
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    .flatMap(({ name }) => db.prepare(`SELECT * FROM ${name}`).all().map((l) => JSON.stringify(l, (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : v)))),
);

test('lib/cofre: só expõe definir, revogar, status, usar e registrarTeste (nunca "ler")', () => {
  const s = criarCofre({ db: { prepare() { return {}; }, exec() {} }, cripto: criarCripto({ chave: chaveAleatoria(1) }) });
  assert.deepEqual(Object.keys(s).sort(), ['definir', 'registrarTeste', 'revogar', 'status', 'usar']);
});

test('definir: guarda cifrado (nunca em claro), status não traz segredo e usar entrega ao callback', async () => {
  const { s, conta } = await cenario();
  try {
    const cofre = criarCofre({ db: s.db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
    cofre.definir(conta, 'pagamento_token', SEGREDO, conta);
    assert.ok(!todasAsLinhas(s.db).includes(SEGREDO), 'segredo em claro no banco');
    assert.ok(!todasAsLinhas(s.plataforma).includes(SEGREDO));
    const st = cofre.status(conta);
    assert.equal(st.find((x) => x.tipo === 'pagamento_token').configurado, true);
    assert.equal(st.find((x) => x.tipo === 'evolution_chave').configurado, false);
    assert.ok(!JSON.stringify(st).includes(SEGREDO) && !JSON.stringify(st).includes('v1.'));
    assert.equal(await cofre.usar(conta, 'pagamento_token', (v) => v === SEGREDO), true);
    assert.equal(await cofre.usar(conta, 'evolution_chave', () => 'x'), null); // não configurado
  } finally { s.fechar(); }
});

test('AAD: o texto cifrado de uma conta/tipo não abre em outra', async () => {
  const { s, conta } = await cenario();
  try {
    const cofre = criarCofre({ db: s.db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
    cofre.definir(conta, 'pagamento_token', SEGREDO, conta);
    const cifrado = s.db.prepare('SELECT segredo_cifrado AS c FROM cofre_credenciais WHERE owner_id = ?').get(conta).c;
    s.db.prepare('UPDATE cofre_credenciais SET segredo_cifrado = ?, tipo = ? WHERE owner_id = ?').run(cifrado, 'evolution_chave', conta);
    await assert.rejects(() => cofre.usar(conta, 'evolution_chave', () => 1)); // adulterado: falha, não devolve
  } finally { s.fechar(); }
});

test('rotação: lê o que foi cifrado com a chave anterior', async () => {
  const { s, conta } = await cenario();
  try {
    criarCofre({ db: s.db, cripto: criarCripto({ chave: chaveAleatoria(7) }) }).definir(conta, 'pagamento_token', SEGREDO, conta);
    const novo = criarCofre({ db: s.db, cripto: criarCripto({ chave: chaveAleatoria(8), chaveAnterior: chaveAleatoria(7) }) });
    assert.equal(await novo.usar(conta, 'pagamento_token', (v) => v), SEGREDO);
    const semAnterior = criarCofre({ db: s.db, cripto: criarCripto({ chave: chaveAleatoria(8) }) });
    await assert.rejects(() => semAnterior.usar(conta, 'pagamento_token', (v) => v));
  } finally { s.fechar(); }
});

test('validação: tipo fora da lista, curto, longo, com espaço ou controle são recusados', async () => {
  const { s, conta } = await cenario();
  try {
    const cofre = criarCofre({ db: s.db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
    for (const [tipo, seg] of [['qualquer', SEGREDO], ['pagamento_token', 'curto'], ['pagamento_token', 'a'.repeat(2001)], ['pagamento_token', 'com espaco no meio'], ['pagamento_token', 'tem\nquebra-de-linha'], ['pagamento_token', 123456789], ['pagamento_token', null]]) {
      assert.throws(() => cofre.definir(conta, tipo, seg, conta), /Credencial inválida|Tipo/);
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM cofre_credenciais').get().n, 0);
  } finally { s.fechar(); }
});

test('substituir: só uma ativa por (conta, tipo) e o texto cifrado antigo é apagado; revogar apaga e registra', async () => {
  const { s, conta } = await cenario();
  try {
    const cofre = criarCofre({ db: s.db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
    cofre.definir(conta, 'pagamento_token', SEGREDO, conta);
    cofre.definir(conta, 'pagamento_token', SEGREDO2, conta);
    const linhas = s.db.prepare('SELECT * FROM cofre_credenciais WHERE owner_id = ?').all(conta);
    assert.equal(linhas.filter((l) => l.revogado_em === null).length, 1);
    assert.ok(linhas.filter((l) => l.revogado_em !== null).every((l) => l.segredo_cifrado === null), 'cifrado antigo deveria ser apagado');
    assert.equal(await cofre.usar(conta, 'pagamento_token', (v) => v), SEGREDO2);
    cofre.revogar(conta, 'pagamento_token', conta);
    assert.equal(cofre.status(conta).find((x) => x.tipo === 'pagamento_token').configurado, false);
    assert.equal(await cofre.usar(conta, 'pagamento_token', (v) => v), null);
    const acoes = s.db.prepare('SELECT acao FROM cofre_eventos WHERE owner_id = ? ORDER BY id').all(conta).map((e) => e.acao);
    assert.deepEqual(acoes, ['definido', 'definido', 'revogado']);
    assert.ok(!todasAsLinhas(s.db).includes(SEGREDO2));
  } finally { s.fechar(); }
});

test('cofre_eventos é append-only e nunca contém segredo', async () => {
  const { s, conta } = await cenario();
  try {
    criarCofre({ db: s.db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) }).definir(conta, 'evolution_chave', SEGREDO, conta);
    assert.throws(() => s.db.prepare('UPDATE cofre_eventos SET acao = ?').run('x'));
    assert.throws(() => s.db.prepare('DELETE FROM cofre_eventos').run());
    assert.ok(!JSON.stringify(s.db.prepare('SELECT * FROM cofre_eventos').all()).includes(SEGREDO));
  } finally { s.fechar(); }
});

test('chave do cofre: obrigatória em produção, nunca igual à de dados, e gera arquivo só em dev', async () => {
  assert.throws(() => carregarChaveCofre({ env: {}, producao: true, arquivoDev: 'x' }), /CHAVE_COFRE/);
  const k = chaveAleatoria(3);
  assert.throws(() => carregarChaveCofre({ env: { CHAVE_COFRE: k, CHAVE_DADOS: k }, producao: true, arquivoDev: 'x' }), /diferente/);
  assert.deepEqual(carregarChaveCofre({ env: { CHAVE_COFRE: k, CHAVE_COFRE_ANTERIOR: chaveAleatoria(4) }, producao: true, arquivoDev: 'x' }), { chave: k, chaveAnterior: chaveAleatoria(4) });
});

// ---- rotas ----
test('rotas: anônimo 401, operador 403, admin define e NADA devolve o segredo', async () => {
  const logs = [];
  const logger = { info: (...a) => logs.push(JSON.stringify(a)), warn: (...a) => logs.push(JSON.stringify(a)), error: (...a) => logs.push(JSON.stringify(a)), debug: (...a) => logs.push(JSON.stringify(a)) };
  const { s, admin } = await cenario({ logger });
  try {
    assert.equal((await fetch(`${s.base}/api/cofre`)).status, 401);

    const r = await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO, senhaAtual: SENHA });
    assert.equal(r.status, 200);
    assert.ok(!JSON.stringify(r.corpo).includes(SEGREDO));
    const g = await admin('GET', '/api/cofre');
    assert.equal(g.status, 200);
    assert.equal(g.corpo.find((x) => x.tipo === 'pagamento_token').configurado, true);
    assert.ok(!JSON.stringify(g.corpo).includes(SEGREDO));
    assert.equal((await admin('GET', '/api/cofre/pagamento_token')).status, 404); // não existe leitura individual

    // operador não mexe
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await op('GET', '/api/cofre')).status, 403);
    assert.equal((await op('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO2, senhaAtual: 'senha-operador-1' })).status, 403);

    assert.ok(!logs.join('\n').includes(SEGREDO), 'segredo apareceu no log');
  } finally { s.fechar(); }
});

test('rotas: exige a senha atual; errada ou ausente = 403 e nada muda', async () => {
  const { s, admin, conta } = await cenario();
  try {
    assert.equal((await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO })).status, 403);
    assert.equal((await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO, senhaAtual: 'errada123' })).status, 403);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM cofre_credenciais WHERE owner_id = ?').get(conta).n, 0);
    assert.equal((await admin('PUT', '/api/cofre/qualquer', { segredo: SEGREDO, senhaAtual: SENHA })).status, 404);
    assert.equal((await admin('PUT', '/api/cofre/pagamento_token', { segredo: 'curto', senhaAtual: SENHA })).status, 400);
    assert.equal((await admin('DELETE', '/api/cofre/pagamento_token', { senhaAtual: 'errada123' })).status, 403);
  } finally { s.fechar(); }
});

test('rotas: revogar e testar (testador injetado; sem testador = 409)', async () => {
  const chamadas = [];
  const testadores = { pagamento_token: async (segredo) => { chamadas.push(segredo); return { ok: true }; } };
  const { s, admin } = await cenario({ testadores });
  try {
    assert.equal((await admin('POST', '/api/cofre/pagamento_token/testar', {})).status, 409); // não configurado
    await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO, senhaAtual: SENHA });
    await admin('PUT', '/api/cofre/evolution_chave', { segredo: SEGREDO2, senhaAtual: SENHA });
    const t = await admin('POST', '/api/cofre/pagamento_token/testar', {});
    assert.equal(t.status, 200);
    assert.equal(t.corpo.ok, true);
    assert.deepEqual(chamadas, [SEGREDO]);
    assert.ok(!JSON.stringify(t.corpo).includes(SEGREDO));
    assert.equal((await admin('POST', '/api/cofre/evolution_chave/testar', {})).status, 409); // sem testador
    const st = (await admin('GET', '/api/cofre')).corpo.find((x) => x.tipo === 'pagamento_token');
    assert.equal(st.testeOk, true);
    assert.equal((await admin('DELETE', '/api/cofre/pagamento_token', { senhaAtual: SENHA })).status, 200);
    assert.equal((await admin('GET', '/api/cofre')).corpo.find((x) => x.tipo === 'pagamento_token').configurado, false);
  } finally { s.fechar(); }
});

test('isolamento: a credencial de uma conta não aparece nem é usada por outra', async () => {
  const { s, admin, conta } = await cenario();
  try {
    const outra = await s.novoUsuario('bia@b.com');
    await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO, senhaAtual: SENHA });
    assert.equal((await outra('GET', '/api/cofre')).corpo.find((x) => x.tipo === 'pagamento_token').configurado, false);
    const cofre = criarCofre({ db: s.db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
    const idOutra = s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('bia@b.com').id;
    assert.equal(await cofre.usar(idOutra, 'pagamento_token', (v) => v), null);
    assert.equal(await cofre.usar(conta, 'pagamento_token', (v) => v), SEGREDO);
  } finally { s.fechar(); }
});

test('publica "pagamento configurado" na plataforma (só 0/1) ao definir e ao revogar', async () => {
  const { s, admin, conta } = await cenario();
  try {
    const ler = () => s.plataforma.prepare('SELECT pagamento_configurado AS p FROM status_servicos WHERE conta_id = ?').get(conta)?.p;
    await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO, senhaAtual: SENHA });
    assert.equal(ler(), 1);
    await admin('DELETE', '/api/cofre/pagamento_token', { senhaAtual: SENHA });
    assert.equal(ler(), 0);
    assert.ok(!todasAsLinhas(s.plataforma).includes(SEGREDO));
  } finally { s.fechar(); }
});

test('exportação LGPD do cliente não traz nada do cofre', async () => {
  const { s, admin } = await cenario();
  try {
    await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO, senhaAtual: SENHA });
    const exp = await admin('GET', '/api/clientes/exportar');
    assert.ok(!JSON.stringify(exp.corpo).includes(SEGREDO));
  } finally { s.fechar(); }
});

test('o dono da credencial vem sempre da sessão: ?conta= e corpo com owner/contaId são ignorados', async () => {
  const { s, admin } = await cenario();
  try {
    const outra = await s.novoUsuario('bia@b.com');
    const idAna = s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('ana@b.com').id;
    await admin('PUT', '/api/cofre/pagamento_token', { segredo: SEGREDO, senhaAtual: SENHA });
    const espiada = await outra('GET', `/api/cofre?conta=${idAna}&owner_id=${idAna}`);
    assert.equal(espiada.corpo.find((x) => x.tipo === 'pagamento_token').configurado, false);
    await outra('PUT', '/api/cofre/evolution_chave', { segredo: SEGREDO2, senhaAtual: SENHA, owner_id: idAna, contaId: idAna });
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM cofre_credenciais WHERE owner_id = ? AND tipo = 'evolution_chave'").get(idAna).n, 0);
  } finally { s.fechar(); }
});
