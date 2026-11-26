import test from 'node:test';
import assert from 'node:assert/strict';
import { SENHA, subirAdm } from './teste-util.js';
import { subir } from '../test-utils.js';
import { garantirConta } from '../lib/plataforma.js';
import { designarUsoProprio } from '../lib/uso-proprio.js';

const livre = (s) => s.adm.exec('DELETE FROM adm_tentativas');
async function logado(s) {
  const { cliente } = await s.entrar();
  const confirma = (extra = {}) => { s.avancar(31_000); return { senha: SENHA, codigo: s.codigo(), ...extra }; };
  return { c: cliente, confirma };
}
const semear = (s) => { for (const [id, nome] of [[1, 'Ana Silva'], [2, 'Bruno Lima'], [3, 'Carla Dias']]) garantirConta(s.plataforma, { id, nome }, s.relogio.agora); };

test('contas: exigem sessão (401 sem cookie) e Origin válido nas mudanças', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const c = s.novoCliente();
    assert.equal((await c('GET', '/api/adm/contas')).status, 401);
    assert.equal((await c('POST', '/api/adm/contas/1/status', {})).status, 401);
    assert.equal((await c('POST', '/api/adm/meu-ambiente', {})).status, 401);
    const { c: l, confirma } = await logado(s);
    assert.equal((await l('POST', '/api/adm/contas/1/status', { para: 'DESATIVADO', motivo: 'teste', ...confirma() }, { Origin: 'https://evil.com' })).status, 403);
  } finally { s.fechar(); }
});

test('GET /contas: só metadados e números (lista fechada), nunca dado de cliente final', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    s.plataforma.prepare('UPDATE uso_conta SET clientes_em_uso = 5, limite = 10 WHERE conta_id = 1').run();
    const { c } = await logado(s);
    const r = await c('GET', '/api/adm/contas');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.contas.length, 3);
    for (const conta of r.corpo.contas) {
      assert.deepEqual(Object.keys(conta).sort(), ['clientesEmUso', 'contatoEmail', 'contatoWhatsapp', 'criadaEm', 'duracaoDias', 'id', 'limite', 'nome', 'origem', 'pagamentoConfigurado', 'planoNome', 'status', 'temporarioAte', 'usoProprio', 'valorCentavos', 'venceEm', 'whatsappConectado']);
    }
    assert.deepEqual(r.corpo.contas.find((x) => x.id === 1).clientesEmUso, 5);
  } finally { s.fechar(); }
});

test('mudar situação: exige senha + código (senha errada não gasta o código); registra no histórico e na auditoria', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const { c, confirma } = await logado(s);
    const corpo = { para: 'DESATIVADO', motivo: 'assinatura vencida' };
    s.avancar(31_000);
    const codigo = s.codigo();
    assert.equal((await c('POST', '/api/adm/contas/1/status', { ...corpo, senha: 'errada', codigo })).status, 401);
    livre(s);
    const ok = await c('POST', '/api/adm/contas/1/status', { ...corpo, senha: SENHA, codigo });
    assert.deepEqual([ok.status, ok.corpo], [200, { ok: true, de: 'ATIVO', para: 'DESATIVADO' }], 'o mesmo código ainda valia');
    assert.equal(s.plataforma.prepare('SELECT status FROM contas WHERE id = 1').get().status, 'DESATIVADO');
    const audit = s.plataforma.prepare('SELECT ator, acao, conta_id, detalhe FROM audit_log').all();
    assert.deepEqual([audit[0].ator, audit[0].acao, audit[0].conta_id], ['super_adm', 'status_alterado', 1]);
    assert.match(audit[0].detalhe, /assinatura vencida/);
    assert.ok(s.eventos.listar().some((e) => e.tipo === 'conta_status_alterado' && /conta 1: ATIVO→DESATIVADO/.test(e.detalhe)));
    // volta a ativar
    assert.equal((await c('POST', '/api/adm/contas/1/status', { para: 'ATIVO', motivo: 'pagou', ...confirma() })).status, 200);
  } finally { s.fechar(); }
});

test('mudar situação: erros de regra voltam 400/404/409 e NADA muda; acesso temporário exige data futura', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const { c, confirma } = await logado(s);
    const tenta = async (id, corpo) => { livre(s); return c('POST', `/api/adm/contas/${id}/status`, { ...corpo, ...confirma() }); };
    assert.equal((await tenta(99, { para: 'DESATIVADO', motivo: 'conta que não existe' })).status, 404);
    assert.equal((await tenta('abc', { para: 'DESATIVADO', motivo: 'id inválido' })).status, 400);
    assert.equal((await tenta(1, { para: 'ATIVO', motivo: 'já está ativa' })).status, 400);
    assert.equal((await tenta(1, { para: 'PENDENTE', motivo: 'transição proibida' })).status, 400);
    assert.equal((await tenta(1, { para: 'XPTO', motivo: 'situação inventada' })).status, 400);
    assert.equal((await tenta(1, { para: 'DESATIVADO' })).status, 400, 'sem motivo');
    assert.equal((await tenta(1, { para: 'DESATIVADO', motivo: '   ' })).status, 400);
    assert.equal((await tenta(1, { para: 'DESATIVADO', motivo: 'x'.repeat(500) })).status, 400);
    assert.equal(s.plataforma.prepare('SELECT status FROM contas WHERE id = 1').get().status, 'ATIVO');
    assert.equal(s.plataforma.prepare('SELECT count(*) AS n FROM audit_log').get().n, 0);

    // temporário: ATIVO → TEMPORARIO não existe; passa por DESATIVADO
    assert.equal((await tenta(2, { para: 'TEMPORARIO', motivo: 'sem data', ate: new Date(s.relogio.agora.getTime() + 864e5 * 7).toISOString() })).status, 400);
    assert.equal((await tenta(2, { para: 'DESATIVADO', motivo: 'pausa' })).status, 200);
    assert.equal((await tenta(2, { para: 'TEMPORARIO', motivo: 'cortesia' })).status, 400, 'sem data');
    assert.equal((await tenta(2, { para: 'TEMPORARIO', motivo: 'cortesia', ate: '2020-01-01' })).status, 400, 'data no passado');
    const fim = new Date(s.relogio.agora.getTime() + 864e5 * 7).toISOString();
    assert.equal((await tenta(2, { para: 'TEMPORARIO', motivo: 'cortesia de 7 dias', ate: fim })).status, 200);
    assert.deepEqual({ ...s.plataforma.prepare('SELECT status, temporario_ate FROM contas WHERE id = 2').get() }, { status: 'TEMPORARIO', temporario_ate: fim });
  } finally { s.fechar(); }
});

test('conta de uso próprio não pode ser desativada pelo Super ADM (409)', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    s.plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = 3').run();
    const { c, confirma } = await logado(s);
    const r = await c('POST', '/api/adm/contas/3/status', { para: 'DESATIVADO', motivo: 'tentativa', ...confirma() });
    assert.equal(r.status, 409);
    assert.equal(s.plataforma.prepare('SELECT status FROM contas WHERE id = 3').get().status, 'ATIVO');
  } finally { s.fechar(); }
});

test('NÃO existe rota para marcar/designar a conta de uso próprio no Super ADM', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const { c, confirma } = await logado(s);
    for (const [m, p, corpo] of [['POST', '/api/adm/contas/1/uso-proprio', { usoProprio: true }], ['PUT', '/api/adm/contas/1', { usoProprio: true }], ['PATCH', '/api/adm/contas/1', { uso_proprio: 1 }], ['POST', '/api/adm/uso-proprio', { contaId: 1 }]]) {
      livre(s);
      assert.equal((await c(m, p, { ...corpo, ...confirma() })).status, 404, `${m} ${p}`);
    }
    // e o campo no corpo da mudança de status é ignorado
    livre(s);
    await c('POST', '/api/adm/contas/1/status', { para: 'DESATIVADO', motivo: 'tentando marcar', usoProprio: true, uso_proprio: 1, ...confirma() });
    assert.equal(s.plataforma.prepare('SELECT count(*) AS n FROM contas WHERE uso_proprio = 1').get().n, 0);
  } finally { s.fechar(); }
});

test('MEU AMBIENTE: exige sessão + identidade confirmada (step-up) e uma conta de uso próprio designada', async () => {
  const s = await subirAdm();
  try {
    semear(s);
    const { c } = await logado(s);
    assert.equal((await c('POST', '/api/adm/meu-ambiente', {})).status, 409, 'logo após o login a confirmação ainda vale (só falta a conta de uso próprio)');
    s.avancar(11 * 60_000); // passou a janela de 10 min da confirmação do login
    const sem = await c('POST', '/api/adm/meu-ambiente', {});
    assert.deepEqual([sem.status, sem.corpo.exigeStepUp], [403, true]);
    s.avancar(31_000);
    assert.equal((await c('POST', '/api/adm/step-up', { senha: SENHA, codigo: s.codigo() })).status, 200);
    const nada = await c('POST', '/api/adm/meu-ambiente', {});
    assert.equal(nada.status, 409, 'nenhuma conta de uso próprio definida');
    s.plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = 1').run();
    const ok = await c('POST', '/api/adm/meu-ambiente', {});
    assert.equal(ok.status, 200);
    assert.match(ok.corpo.bilhete, /^p1\./);
    assert.ok(new Date(ok.corpo.expiraEm) - s.relogio.agora <= 60_000);
    assert.ok(s.eventos.listar().some((e) => e.tipo === 'meu_ambiente_bilhete'));
  } finally { s.fechar(); }
});

test('PONTA A PONTA: bilhete do api-adm é aceito pelo api-app SÓ para a conta de uso próprio (e uma vez)', async () => {
  const app = await subir();
  const adm = await subirAdm({ plataforma: app.plataforma, ponte: app.ponte });
  try {
    await app.novoUsuario('dono@loja.com');
    await app.novoUsuario('comprador@loja.com');
    const id = (e) => app.db.prepare('SELECT id FROM usuarios WHERE email = ?').get(e).id;
    designarUsoProprio({ db: app.db, plataforma: app.plataforma, email: 'dono@loja.com' });

    const { c } = await logado(adm);
    adm.avancar(31_000);
    await c('POST', '/api/adm/step-up', { senha: SENHA, codigo: adm.codigo() });
    const { bilhete } = (await c('POST', '/api/adm/meu-ambiente', {})).corpo;

    const entrar = async (b) => {
      const r = await fetch(`${app.base}/api/ponte/entrar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' }, body: JSON.stringify({ bilhete: b }) });
      return { status: r.status, corpo: await r.json(), cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
    };
    const r = await entrar(bilhete);
    assert.equal(r.status, 200);
    assert.equal(r.corpo.id, id('dono@loja.com'));
    assert.notEqual(r.corpo.id, id('comprador@loja.com'));
    assert.equal((await entrar(bilhete)).status, 401, 'uso único');
    // a sessão de comprador criada NÃO vale no api-adm, e a do Super ADM não vale no api-app
    assert.equal((await adm.novoCliente()('GET', '/api/adm/contas', undefined, { Cookie: r.cookie })).status, 401);
    const viaAdm = await fetch(`${app.base}/api/clientes`, { headers: { Cookie: c.cookie() } });
    assert.equal(viaAdm.status, 401);
  } finally { app.fechar(); adm.fechar(); }
});
