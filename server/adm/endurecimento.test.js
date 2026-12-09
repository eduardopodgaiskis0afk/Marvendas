import test from 'node:test';
import assert from 'node:assert/strict';
import { SENHA, subirAdm } from './teste-util.js';
import { subir } from '../test-utils.js';
import { avisarTrocasPendentes, aplicarTrocasEmail, cancelarTrocaPorToken } from '../lib/troca-email.js';
import { enviarConvitesPendentes } from '../lib/ativacao.js';

// Endurecimento (auditoria do Checkpoint C): o Super ADM nunca conhece o token do convite; a troca de e-mail tem carência de 72 h,
// aviso ao e-mail antigo e cancelamento por link; só o app/worker gera esses tokens.
const livre = (s) => s.adm.exec('DELETE FROM adm_tentativas');
async function ambiente() {
  const s = await subirAdm();
  const app = await subir(() => s.relogio.agora, { plataforma: s.plataforma, ponte: s.ponte });
  const { cliente } = await s.entrar();
  const confirma = (extra = {}) => { s.avancar(31_000); return { senha: SENHA, codigo: s.codigo(), ...extra }; };
  return { s, app, c: cliente, confirma, fechar: () => { app.fechar(); s.fechar(); } };
}
const HORA = 3_600_000;
const URL_APP = 'http://localhost:5173';

test('convite: o Super ADM não recebe token em NENHUMA resposta; o worker gera o token real e reenvio invalida o anterior', async () => {
  const { s, app, c, confirma, fechar } = await ambiente();
  try {
    livre(s);
    const r = await c('POST', '/api/adm/ativacoes', { chave: 'venda-endur-01', nome: 'Rita Dias', email: 'rita@loja.com', motivo: 'pagou no Pix', ...confirma() });
    assert.equal(r.status, 201);
    assert.ok(!JSON.stringify(r.corpo).match(/token/i), 'sem token na resposta de criar');
    livre(s);
    const lista = (await c('GET', '/api/adm/ativacoes')).corpo;
    assert.ok(!JSON.stringify(lista).match(/token/i));
    // enquanto o worker não rodou, QUALQUER token é inválido (o hash guardado é de um valor que ninguém conhece)
    const caixa = [];
    const email = { enviar: async (m) => { caixa.push(m); } };
    const tokenAleatorio = 'a'.repeat(43);
    assert.equal((await fetch(`${app.base}/api/convite/aceitar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: tokenAleatorio, senha: 'senha-forte-123' }) })).status, 400);
    // o worker envia ao e-mail do comprador
    assert.deepEqual(await enviarConvitesPendentes({ plataforma: s.plataforma, email, appUrl: URL_APP, agora: s.relogio.agora }), { enviados: 1, falhas: 0 });
    assert.equal(caixa.length, 1);
    assert.equal(caixa[0].para, 'rita@loja.com');
    const token1 = /#convite\/([A-Za-z0-9_-]{43})/.exec(caixa[0].texto)[1];
    // rodar de novo não reenvia (nada pendente)
    assert.deepEqual(await enviarConvitesPendentes({ plataforma: s.plataforma, email, appUrl: URL_APP, agora: s.relogio.agora }), { enviados: 0, falhas: 0 });
    // reenviar pelo Super ADM: de novo sem token; o anterior morre quando o worker emite o novo
    const id = s.plataforma.prepare('SELECT id FROM convites_ativacao').get().id;
    livre(s);
    const re = await c('POST', `/api/adm/ativacoes/${id}/reenviar`, { motivo: 'não chegou', ...confirma() });
    assert.equal(re.status, 200);
    assert.ok(!JSON.stringify(re.corpo).match(/token/i));
    await enviarConvitesPendentes({ plataforma: s.plataforma, email, appUrl: URL_APP, agora: s.relogio.agora });
    assert.equal(caixa.length, 2);
    const token2 = /#convite\/([A-Za-z0-9_-]{43})/.exec(caixa[1].texto)[1];
    assert.notEqual(token1, token2);
    const aceitar = (token) => fetch(`${app.base}/api/convite/aceitar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, senha: 'senha-forte-123' }) });
    assert.equal((await aceitar(token1)).status, 400, 'token antigo não vale');
    assert.equal((await aceitar(token2)).status, 201);
  } finally { fechar(); }
});

test('convite: falha no envio volta a pendente e tenta de novo; cancelado nunca é enviado; vencido não é enviado', async () => {
  const { s, c, confirma, fechar } = await ambiente();
  try {
    livre(s);
    await c('POST', '/api/adm/ativacoes', { chave: 'venda-endur-02', nome: 'Rita Dias', email: 'rita@loja.com', motivo: 'pagou no Pix', ...confirma() });
    const falho = { enviar: async () => { throw new Error('smtp caiu'); } };
    assert.deepEqual(await enviarConvitesPendentes({ plataforma: s.plataforma, email: falho, appUrl: URL_APP, agora: s.relogio.agora }), { enviados: 0, falhas: 1 });
    assert.equal(s.plataforma.prepare('SELECT envio_pendente FROM convites_ativacao').get().envio_pendente, 1, 'volta a pendente');
    const caixa = [];
    assert.equal((await enviarConvitesPendentes({ plataforma: s.plataforma, email: { enviar: async (m) => { caixa.push(m); } }, appUrl: URL_APP, agora: s.relogio.agora })).enviados, 1);
    // cancelado
    livre(s);
    await c('POST', '/api/adm/ativacoes', { chave: 'venda-endur-03', nome: 'Zé Souza', email: 'ze@loja.com', motivo: 'pagou no Pix', ...confirma() });
    const id = s.plataforma.prepare("SELECT id FROM convites_ativacao WHERE email = 'ze@loja.com'").get().id;
    livre(s);
    await c('POST', `/api/adm/ativacoes/${id}/cancelar`, { motivo: 'desistiu', ...confirma() });
    assert.equal((await enviarConvitesPendentes({ plataforma: s.plataforma, email: { enviar: async (m) => { caixa.push(m); } }, appUrl: URL_APP, agora: s.relogio.agora })).enviados, 0);
    // vencido
    livre(s);
    await c('POST', '/api/adm/ativacoes', { chave: 'venda-endur-04', nome: 'Lia Gomes', email: 'lia@loja.com', motivo: 'pagou no Pix', ...confirma() });
    const futuro = new Date(s.relogio.agora.getTime() + 8 * 24 * HORA);
    assert.equal((await enviarConvitesPendentes({ plataforma: s.plataforma, email: { enviar: async (m) => { caixa.push(m); } }, appUrl: URL_APP, agora: futuro })).enviados, 0);
    assert.equal(caixa.length, 1);
  } finally { fechar(); }
});

async function pedirTroca(ctx, novoEmail) {
  const { s, app, c, confirma } = ctx;
  await app.novoUsuario('dona@antigo.com');
  const dono = app.db.prepare("SELECT id FROM usuarios WHERE email = 'dona@antigo.com'").get().id;
  livre(s);
  const r = await c('POST', `/api/adm/contas/${dono}/trocar-email`, { novoEmail, motivo: 'cliente pediu', ...confirma() });
  assert.equal(r.status, 202, JSON.stringify(r.corpo));
  return dono;
}

test('troca de e-mail: o dono cancela pelo link do e-mail antigo (uso único); o Super ADM nunca vê o token; nada é aplicado depois', async () => {
  const ctx = await ambiente();
  const { s, app, c, fechar } = ctx;
  try {
    const dono = await pedirTroca(ctx, 'atacante@evil.com');
    const caixa = [];
    const email = { enviar: async (m) => { caixa.push(m); } };
    await avisarTrocasPendentes({ privado: app.db, plataforma: s.plataforma, email, appUrl: URL_APP, agora: s.relogio.agora });
    assert.equal(caixa.length, 1);
    assert.equal(caixa[0].para, 'dona@antigo.com', 'o aviso vai ao e-mail ANTIGO');
    assert.ok(!caixa[0].texto.includes('atacante@evil.com'), 'o novo aparece só mascarado');
    assert.match(caixa[0].texto, /a\*\*\*@evil\.com/);
    assert.match(caixa[0].texto, /72 horas/);
    const token = /#cancelar-troca\/([A-Za-z0-9_-]{43})/.exec(caixa[0].texto)[1];
    // o Super ADM não vê token nem hash na lista
    livre(s);
    const trocas = (await c('GET', `/api/adm/contas/${dono}/trocas-email`)).corpo.trocas;
    assert.deepEqual(Object.keys(trocas[0]).sort(), ['aplicarApos', 'avisoEnviadoEm', 'criadaEm', 'estado', 'falha', 'id', 'resolvidaEm']);
    assert.ok(!JSON.stringify(trocas).includes(token));
    // cancelamento pela rota pública (neutra para token ruim)
    const post = (t) => fetch(`${app.base}/api/troca-email/cancelar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t }) });
    for (const ruim of ['curto', 'a'.repeat(43), '../../x', 123, null]) assert.equal((await post(ruim)).status, 400, String(ruim));
    assert.equal((await post(token)).status, 200);
    assert.equal((await post(token)).status, 400, 'uso único');
    assert.equal(s.plataforma.prepare('SELECT estado FROM trocas_email').get().estado, 'CANCELADA');
    assert.ok(s.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'troca_email_cancelada'").get());
    // passada a carência, NADA é aplicado
    const depois = new Date(s.relogio.agora.getTime() + 100 * HORA);
    assert.deepEqual(await aplicarTrocasEmail({ privado: app.db, plataforma: s.plataforma, email, agora: depois }), { aplicadas: 0, falhas: 0 });
    assert.equal(app.db.prepare('SELECT email FROM usuarios WHERE id = ?').get(dono).email, 'dona@antigo.com');
    // e já dá para pedir outra (a anterior não está mais pendente)
    livre(s);
    assert.equal((await c('POST', `/api/adm/contas/${dono}/trocar-email`, { novoEmail: 'outro@novo.com', motivo: 'de novo', senha: SENHA, codigo: (s.avancar(31_000), s.codigo()) })).status, 202);
  } finally { fechar(); }
});

test('troca de e-mail: depois de aplicada o link não cancela mais; sem aviso enviado não aplica; limite de tentativas no cancelamento', async () => {
  const ctx = await ambiente();
  const { s, app, fechar } = ctx;
  try {
    const dono = await pedirTroca(ctx, 'novo@loja.com');
    const caixa = [];
    const email = { enviar: async (m) => { caixa.push(m); } };
    const depois = new Date(s.relogio.agora.getTime() + 73 * HORA);
    // sem aviso enviado: não aplica, mesmo passada a carência
    assert.deepEqual(await aplicarTrocasEmail({ privado: app.db, plataforma: s.plataforma, email, agora: depois }), { aplicadas: 0, falhas: 0 });
    await avisarTrocasPendentes({ privado: app.db, plataforma: s.plataforma, email, appUrl: URL_APP, agora: s.relogio.agora });
    const token = /#cancelar-troca\/([A-Za-z0-9_-]{43})/.exec(caixa[0].texto)[1];
    assert.equal((await aplicarTrocasEmail({ privado: app.db, plataforma: s.plataforma, email, agora: depois })).aplicadas, 1);
    assert.equal(app.db.prepare('SELECT email FROM usuarios WHERE id = ?').get(dono).email, 'novo@loja.com');
    assert.equal(cancelarTrocaPorToken(s.plataforma, token, depois), false, 'troca já aplicada não se cancela');
    assert.equal(cancelarTrocaPorToken(s.plataforma, 'x'.repeat(5), depois), false);
  } finally { fechar(); }
});

test('pedido pago guarda o WhatsApp só até o pagamento (depois, zerado); pagamento duplicado deixa trilha na auditoria', async () => {
  const { criarBancoFake } = await import('../lib/bank/fake.js');
  const { abrirBanco } = await import('../db.js');
  const { MIGRACOES } = await import('../bancos.js');
  const { criarPlano } = await import('../lib/planos-sistema.js');
  const { criarPedido, processarPagamento } = await import('../lib/checkout.js');
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  const banco = criarBancoFake({ segredo: 'segredo-de-teste-do-webhook-0123456789' });
  const agora = new Date('2026-12-01T15:00:00Z');
  const plano = criarPlano(plataforma, { nome: 'Pro', precoCentavos: 9900, duracaoQtd: 1, duracaoUnidade: 'MESES' }, agora);
  const p = await criarPedido(plataforma, banco, { planoId: plano.id, nome: 'Rita Dias', email: 'rita@loja.com', whatsapp: '11912345678' }, agora);
  const ped = plataforma.prepare('SELECT id_externo, whatsapp FROM pedidos_checkout WHERE id = ?').get(p.id);
  assert.equal(ped.whatsapp, '11912345678');
  const ctx = { emailJaTemConta: () => false, agora };
  assert.equal(processarPagamento(plataforma, { eventoId: 'ev-a-1', idExterno: ped.id_externo, valorCentavos: 9900 }, ctx).resultado, 'pago');
  assert.equal(plataforma.prepare('SELECT whatsapp FROM pedidos_checkout WHERE id = ?').get(p.id).whatsapp, '0000000000');
  assert.equal(processarPagamento(plataforma, { eventoId: 'ev-a-2', idExterno: ped.id_externo, valorCentavos: 9900 }, ctx).resultado, 'ignorado');
  const a = plataforma.prepare("SELECT ator, detalhe FROM audit_log WHERE acao = 'pagamento_duplicado'").all();
  assert.equal(a.length, 1);
  assert.ok(!/rita|11912/i.test(a[0].detalhe));
});

test('troca de e-mail de conta que não existe mais no app: encerrada como FALHOU, sem erro; criarConvite adiado não devolve token', async () => {
  const ctx = await ambiente();
  const { s, app, fechar } = ctx;
  try {
    const dono = await pedirTroca(ctx, 'novo@loja.com');
    s.plataforma.prepare('UPDATE trocas_email SET conta_id = 9999 WHERE conta_id = ?').run(dono); // a conta não existe mais no app
    const caixa = [];
    const r = await avisarTrocasPendentes({ privado: app.db, plataforma: s.plataforma, email: { enviar: async (m) => { caixa.push(m); } }, appUrl: URL_APP, agora: s.relogio.agora });
    assert.deepEqual(r, { avisadas: 0, falhas: 0 });
    assert.equal(caixa.length, 0);
    assert.deepEqual({ ...s.plataforma.prepare('SELECT estado, falha FROM trocas_email').get() }, { estado: 'FALHOU', falha: 'CONTA_INEXISTENTE' });
    const { criarConvite } = await import('../lib/ativacao.js');
    const c = criarConvite(s.plataforma, { chave: 'adiado-unit-01', nome: 'Rita', email: 'rita@loja.com', motivo: 'teste', agora: s.relogio.agora, adiarToken: true });
    assert.equal(c.token, null);
  } finally { fechar(); }
});
