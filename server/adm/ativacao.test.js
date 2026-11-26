import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { SENHA, subirAdm } from './teste-util.js';
import { subir } from '../test-utils.js';
import { garantirConta } from '../lib/plataforma.js';
import { alterarStatus } from '../lib/contas.js';
import { aplicarTrocasEmail, avisarTrocasPendentes } from '../lib/troca-email.js';
import { enviarConvitesPendentes } from '../lib/ativacao.js';

// T20: venda direta. O Super ADM cria um CONVITE (nunca vê nem define a senha do comprador); o comprador escolhe a senha pelo link.
// Faturamento manual idempotente e imutável; troca do e-mail de login só pedida pelo Super ADM (aplicada e avisada pelo app).
const livre = (s) => s.adm.exec('DELETE FROM adm_tentativas');
async function logado(s) {
  const { cliente } = await s.entrar();
  const confirma = (extra = {}) => { s.avancar(31_000); return { senha: SENHA, codigo: s.codigo(), ...extra }; };
  return { c: cliente, confirma };
}
const BASE = { chave: 'venda-0001-ana', nome: 'Ana Silva', email: 'Ana@Loja.com', plano: { planoNome: 'Profissional', valorCentavos: 9900, duracaoDias: 30, vencimento: '2026-12-20', limite: 10 }, motivo: 'pagou no Pix' };
// a caixa também recebe avisos de login do Super ADM: só os e-mails de convite interessam
const convites = (caixa) => caixa.filter((m) => /#convite\//.test(m.texto));
const tokenDoEmail = (caixa) => /#convite\/([A-Za-z0-9_-]+)/.exec(convites(caixa).at(-1).texto)?.[1];

// O Super ADM NUNCA envia nem conhece o token do convite: o worker (app) gera o token real e manda ao e-mail do comprador.
const despachar = (s) => enviarConvitesPendentes({ plataforma: s.plataforma, email: { enviar: async (m) => { s.caixa.push(m); } }, appUrl: 'http://localhost:5173', agora: s.relogio.agora });

// o app dos compradores e o api-adm compartilham o MESMO plataforma.db e o mesmo relógio
async function ambiente() {
  const s = await subirAdm();
  const app = await subir(() => s.relogio.agora, { plataforma: s.plataforma, ponte: s.ponte });
  return { s, app, fechar: () => { app.fechar(); s.fechar(); } };
}

test('criar ativação: exige sessão e confirmação; cria só o convite (token só por e-mail), audita sem e-mail e envia o link no fragmento', async () => {
  const { s, fechar } = await ambiente();
  try {
    const sem = s.novoCliente();
    assert.equal((await sem('POST', '/api/adm/ativacoes', BASE)).status, 401);
    assert.equal((await sem('GET', '/api/adm/ativacoes')).status, 401);
    const { c, confirma } = await logado(s);
    assert.equal((await c('POST', '/api/adm/ativacoes', BASE)).status, 401, 'sem senha e código');
    livre(s);
    const r = await c('POST', '/api/adm/ativacoes', { ...BASE, ...confirma() });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.deepEqual([r.corpo.repetido, r.corpo.estado], [false, 'PENDENTE']);
    assert.equal(convites(s.caixa).length, 0, 'o processo do Super ADM não envia o convite');
    assert.deepEqual({ ...s.plataforma.prepare('SELECT envio_pendente, enviado_em FROM convites_ativacao').get() }, { envio_pendente: 1, enviado_em: null });
    await despachar(s);
    assert.equal(s.plataforma.prepare('SELECT envio_pendente FROM convites_ativacao').get().envio_pendente, 0);
    assert.equal(convites(s.caixa).length, 1);
    const email = convites(s.caixa)[0];
    assert.equal(email.para, 'ana@loja.com');
    assert.match(email.texto, /http:\/\/localhost:5173\/#convite\/[A-Za-z0-9_-]{43}/);
    assert.match(email.texto, /escolha a sua própria senha/);
    const token = tokenDoEmail(s.caixa);
    // o banco guarda SÓ o hash do token
    const linha = s.plataforma.prepare('SELECT token_hash, estado, email, enviado_em FROM convites_ativacao').get();
    assert.equal(linha.token_hash, crypto.createHash('sha256').update(token).digest('hex'));
    assert.ok(!JSON.stringify(s.plataforma.prepare('SELECT * FROM convites_ativacao').all()).includes(token));
    assert.ok(linha.enviado_em, 'marcou como enviado');
    // auditoria: sem e-mail do comprador
    const a = s.plataforma.prepare("SELECT ator, acao, detalhe FROM audit_log WHERE acao = 'convite_criado'").get();
    assert.deepEqual([a.ator, a.acao], ['super_adm', 'convite_criado']);
    assert.match(a.detalhe, /pagou no Pix/);
    assert.ok(!/ana@loja/i.test(a.detalhe));
    // lista: campos fechados, nunca o token
    livre(s);
    const lista = (await c('GET', '/api/adm/ativacoes')).corpo.convites;
    assert.equal(lista.length, 1);
    assert.deepEqual(Object.keys(lista[0]).sort(), ['contaId', 'criadoEm', 'duracaoDias', 'email', 'enviadoEm', 'estado', 'expiraEm', 'id', 'limite', 'nome', 'planoNome', 'usadoEm', 'valorCentavos', 'venceEm']);
    assert.ok(!JSON.stringify(lista).includes(token));
    assert.equal(lista[0].estado, 'PENDENTE');
  } finally { fechar(); }
});

test('criar ativação: valida tudo e não grava nada em caso de erro; um convite pendente por e-mail', async () => {
  const { s, fechar } = await ambiente();
  try {
    const { c, confirma } = await logado(s);
    const tenta = async (corpo) => { livre(s); return c('POST', '/api/adm/ativacoes', { ...BASE, ...corpo, ...confirma() }); };
    for (const [corpo, msg] of [
      [{ chave: 'curta' }, /chave/i], [{ chave: 'tem espaço aqui' }, /chave/i], [{ nome: '' }, /nome/i], [{ nome: 'x'.repeat(101) }, /nome/i],
      [{ email: 'sem-arroba' }, /e-mail/i], [{ email: 'a b@c.com' }, /e-mail/i], [{ motivo: '' }, /motivo/i], [{ motivo: 'x'.repeat(200) }, /motivo/i],
      [{ plano: { valorCentavos: -1 } }, /valor/i], [{ plano: { limite: 1.5 } }, /limite/i], [{ plano: { vencimento: '2026-02-30' } }, /vencimento/i], [{ plano: { status: 'ATIVO' } }, /não aceito/i],
      [{ pagamento: { valorCentavos: 'x' } }, /valor/i], [{ pagamento: { valorCentavos: 100, recebidoEm: 'ontem' } }, /vencimento|data/i], [{ pagamento: [] }, /pagamento/i],
    ]) {
      const r = await tenta(corpo);
      assert.equal(r.status, 400, JSON.stringify(corpo));
      assert.match(r.corpo.erro, msg, JSON.stringify(corpo));
    }
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM convites_ativacao').get().n, 0);
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM audit_log').get().n, 0);
    assert.equal((await tenta({})).status, 201);
    const dup = await tenta({ chave: 'venda-0002-outra' });
    assert.equal(dup.status, 409, 'mesmo e-mail com convite pendente');
    assert.match(dup.corpo.erro, /pendente/i);
  } finally { fechar(); }
});

test('idempotência: repetir a mesma chave com os mesmos dados não cria outro nem reenvia; dados diferentes na mesma chave é 409', async () => {
  const { s, fechar } = await ambiente();
  try {
    const { c, confirma } = await logado(s);
    livre(s);
    const a = await c('POST', '/api/adm/ativacoes', { ...BASE, ...confirma() });
    await despachar(s);
    livre(s);
    const b = await c('POST', '/api/adm/ativacoes', { ...BASE, ...confirma() });
    assert.deepEqual([b.status, b.corpo.repetido, b.corpo.id], [200, true, a.corpo.id]);
    await despachar(s);
    assert.equal(convites(s.caixa).length, 1, 'não reenviou');
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM convites_ativacao').get().n, 1);
    livre(s);
    const diff = await c('POST', '/api/adm/ativacoes', { ...BASE, plano: { ...BASE.plano, valorCentavos: 100 }, ...confirma() });
    assert.equal(diff.status, 409);
    assert.match(diff.corpo.erro, /idempot/i);
  } finally { fechar(); }
});

test('aceite ponta a ponta: o comprador escolhe a PRÓPRIA senha; contrato e pagamento são aplicados; link de uso único', async () => {
  const { s, app, fechar } = await ambiente();
  try {
    const { c, confirma } = await logado(s);
    livre(s);
    const pagamento = { valorCentavos: 9900, referenciaDias: 30, recebidoEm: '2026-11-20' };
    assert.equal((await c('POST', '/api/adm/ativacoes', { ...BASE, plano: { ...BASE.plano, vencimento: undefined }, pagamento, ...confirma() })).status, 201);
    await despachar(s);
    const token = tokenDoEmail(s.caixa);
    const anon = await app.entrar('ninguem@x.com', 'nada-nada-1');
    // verificar: mostra só o que o comprador já sabe; token errado → resposta neutra
    const v = await anon('POST', '/api/convite/verificar', { token });
    assert.deepEqual(v.corpo, { nome: 'Ana Silva', email: 'ana@loja.com', planoNome: 'Profissional' });
    for (const t of ['x'.repeat(43), 'curto', '', undefined, 123]) assert.equal((await anon('POST', '/api/convite/verificar', { token: t })).status, 400);
    // senha fraca não gasta o convite
    assert.equal((await anon('POST', '/api/convite/aceitar', { token, senha: '123' })).status, 400);
    assert.equal((await anon('POST', '/api/convite/verificar', { token })).status, 200);
    // aceita
    const ok = await anon('POST', '/api/convite/aceitar', { token, senha: 'minha-senha-forte-1' });
    assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
    assert.equal((await anon('POST', '/api/convite/aceitar', { token, senha: 'outra-senha-forte-2' })).status, 400, 'uso único');
    assert.equal((await anon('POST', '/api/convite/verificar', { token })).status, 400);
    // o comprador entra com a senha que ELE escolheu
    const u = await app.entrar('ana@loja.com', 'minha-senha-forte-1');
    assert.equal((await u('GET', '/api/me')).corpo.email, 'ana@loja.com');
    const dono = app.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@loja.com'").get().id;
    assert.equal(app.db.prepare('SELECT papel FROM usuarios WHERE id = ?').get(dono).papel, 'admin');
    // contrato aplicado na plataforma
    const conta = s.plataforma.prepare('SELECT status, origem, plano_nome, valor_centavos, duracao_dias, vence_em FROM contas WHERE id = ?').get(dono);
    assert.deepEqual({ ...conta }, { status: 'ATIVO', origem: 'manual', plano_nome: 'Profissional', valor_centavos: 9900, duracao_dias: 30, vence_em: '2026-12-20' });
    assert.equal(s.plataforma.prepare('SELECT limite FROM uso_conta WHERE conta_id = ?').get(dono).limite, 10);
    assert.equal(s.plataforma.prepare('SELECT conta_id FROM pagamentos_manuais').get().conta_id, dono, 'pagamento ligado à conta');
    const conv = s.plataforma.prepare('SELECT estado, token_hash, usado_em, conta_id FROM convites_ativacao').get();
    assert.deepEqual([conv.estado, conv.token_hash, conv.conta_id], ['USADO', null, dono]);
    assert.ok(conv.usado_em);
    // a senha nunca passou pelo Super ADM: nada de hash de senha na plataforma
    assert.ok(!/senha_hash|\$2[aby]\$/.test(JSON.stringify([s.plataforma.prepare('SELECT * FROM convites_ativacao').all(), s.plataforma.prepare('SELECT * FROM audit_log').all()])));
    assert.ok(s.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'convite_aceito' AND ator = 'sistema'").get());
    // o Super ADM vê o convite como USADO e ligado à conta
    livre(s);
    assert.equal((await c('GET', '/api/adm/ativacoes')).corpo.convites[0].estado, 'USADO');
  } finally { fechar(); }
});

test('aceite: 5 pedidos simultâneos = 1 conta; e-mail já em uso devolve o convite; link vencido/reenviado/cancelado é neutro', async () => {
  const { s, app, fechar } = await ambiente();
  try {
    const { c, confirma } = await logado(s);
    livre(s);
    await c('POST', '/api/adm/ativacoes', { ...BASE, ...confirma() });
    await despachar(s);
    const token = tokenDoEmail(s.caixa);
    const anon = await app.entrar('ninguem@x.com', 'nada-nada-1');
    const rs = await Promise.all(Array.from({ length: 5 }, () => anon('POST', '/api/convite/aceitar', { token, senha: 'minha-senha-forte-1' })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 400, 400, 400, 400]);
    assert.equal(app.db.prepare("SELECT count(*) n FROM usuarios WHERE email = 'ana@loja.com'").get().n, 1);

    // e-mail já existente no sistema: 409 e o convite continua válido
    livre(s);
    await app.novoUsuario('bia@loja.com');
    await c('POST', '/api/adm/ativacoes', { ...BASE, chave: 'venda-0009-bia', email: 'bia@loja.com', ...confirma() });
    await despachar(s);
    const tBia = tokenDoEmail(s.caixa);
    const conflito = await anon('POST', '/api/convite/aceitar', { token: tBia, senha: 'minha-senha-forte-1' });
    assert.equal(conflito.status, 409);
    assert.equal((await anon('POST', '/api/convite/verificar', { token: tBia })).status, 200, 'o convite não foi gasto');

    // reenviar troca o token: o antigo deixa de valer
    livre(s);
    const id = s.plataforma.prepare("SELECT id FROM convites_ativacao WHERE estado = 'PENDENTE'").get().id;
    assert.equal((await c('POST', `/api/adm/ativacoes/${id}/reenviar`, { motivo: 'não chegou', ...confirma() })).status, 200);
    await despachar(s);
    assert.equal((await anon('POST', '/api/convite/verificar', { token: tBia })).status, 400);
    const novo = tokenDoEmail(s.caixa);
    assert.notEqual(novo, tBia);
    assert.equal((await anon('POST', '/api/convite/verificar', { token: novo })).status, 200);
    // cancelar invalida; usado/cancelado não reenvia
    livre(s);
    assert.equal((await c('POST', `/api/adm/ativacoes/${id}/cancelar`, { motivo: 'desistiu', ...confirma() })).status, 200);
    assert.equal((await anon('POST', '/api/convite/verificar', { token: novo })).status, 400);
    livre(s);
    assert.equal((await c('POST', `/api/adm/ativacoes/${id}/reenviar`, { motivo: 'tentativa', ...confirma() })).status, 409);
    livre(s);
    assert.equal((await c('POST', `/api/adm/ativacoes/${id}/cancelar`, { motivo: 'de novo', ...confirma() })).status, 409);
    assert.equal((await c('POST', '/api/adm/ativacoes/999/cancelar', { motivo: 'não existe', ...confirma() })).status, 404);
    // vencimento do link (7 dias)
    livre(s);
    await c('POST', '/api/adm/ativacoes', { ...BASE, chave: 'venda-0010-cai', email: 'cai@loja.com', ...confirma() });
    await despachar(s);
    const tCai = tokenDoEmail(s.caixa);
    s.avancar(8 * 24 * 3600 * 1000);
    assert.equal((await anon('POST', '/api/convite/verificar', { token: tCai })).status, 400);
    assert.equal((await anon('POST', '/api/convite/aceitar', { token: tCai, senha: 'minha-senha-forte-1' })).status, 400);
    livre(s);
    const { c: depois } = await logado(s); // a sessão do Super ADM também venceu em 8 dias
    assert.equal((await depois('GET', '/api/adm/ativacoes')).corpo.convites.find((x) => x.email === 'cai@loja.com').estado, 'EXPIRADO');
  } finally { fechar(); }
});

test('faturamento manual: idempotente, estende o vencimento, pode reativar e nunca é reescrito', async () => {
  const s = await subirAdm();
  try {
    garantirConta(s.plataforma, { id: 1, nome: 'Ana Silva' }, s.relogio.agora);
    const { c, confirma } = await logado(s);
    const pagar = async (corpo) => { livre(s); return c('POST', '/api/adm/contas/1/pagamentos', { motivo: 'pagou no Pix', ...corpo, ...confirma() }); };
    assert.equal((await c('POST', '/api/adm/contas/1/pagamentos', { chave: 'pag-0001-ana', valorCentavos: 9900 })).status, 401);
    const p1 = await pagar({ chave: 'pag-0001-ana', valorCentavos: 9900, referenciaDias: 30, recebidoEm: '2026-11-20' });
    assert.equal(p1.status, 201, JSON.stringify(p1.corpo));
    assert.equal(p1.corpo.venceEm, '2026-12-20', 'sem vencimento anterior: conta a partir de hoje');
    // repetir não cobra de novo
    const p2 = await pagar({ chave: 'pag-0001-ana', valorCentavos: 9900, referenciaDias: 30, recebidoEm: '2026-11-20' });
    assert.deepEqual([p2.status, p2.corpo.repetido, p2.corpo.id], [200, true, p1.corpo.id]);
    assert.equal(s.plataforma.prepare('SELECT vence_em FROM contas WHERE id = 1').get().vence_em, '2026-12-20');
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM pagamentos_manuais').get().n, 1);
    assert.equal((await pagar({ chave: 'pag-0001-ana', valorCentavos: 100, referenciaDias: 30, recebidoEm: '2026-11-20' })).status, 409, 'mesma chave, outros dados');
    // novo pagamento antes de vencer soma a partir do vencimento atual (não perde dias)
    const p3 = await pagar({ chave: 'pag-0002-ana', valorCentavos: 9900, referenciaDias: 30 });
    assert.equal(p3.corpo.venceEm, '2027-01-19');
    // usa a duração do contrato quando não informa os dias
    s.plataforma.prepare('UPDATE contas SET duracao_dias = 90, vence_em = ? WHERE id = 1').run('2026-01-01');
    assert.equal((await pagar({ chave: 'pag-0003-ana', valorCentavos: 100 })).corpo.venceEm, '2027-02-18', 'vencido: conta a partir de hoje (20/11) + 90 dias');
    // reativar junto
    alterarStatus(s.plataforma, { contaId: 1, para: 'DESATIVADO', motivo: 'atrasou', agora: s.relogio.agora });
    const r = await pagar({ chave: 'pag-0004-ana', valorCentavos: 9900, referenciaDias: 30, ativar: true });
    assert.equal(r.corpo.reativada, true);
    assert.equal(s.plataforma.prepare('SELECT status FROM contas WHERE id = 1').get().status, 'ATIVO');
    // validações
    for (const corpo of [{ chave: 'curta', valorCentavos: 1 }, { chave: 'pag-0005-ana' }, { chave: 'pag-0005-ana', valorCentavos: -1 }, { chave: 'pag-0005-ana', valorCentavos: 1, referenciaDias: 0 }, { chave: 'pag-0005-ana', valorCentavos: 1, recebidoEm: '2026-13-01' }, { chave: 'pag-0005-ana', valorCentavos: 1, ativar: 'sim' }]) {
      assert.equal((await pagar(corpo)).status, 400, JSON.stringify(corpo));
    }
    livre(s);
    assert.equal((await c('POST', '/api/adm/contas/99/pagamentos', { chave: 'pag-0006-ana', valorCentavos: 1, motivo: 'conta que não existe', ...confirma() })).status, 404);
    // histórico e auditoria
    livre(s);
    const lista = (await c('GET', '/api/adm/contas/1/pagamentos')).corpo.pagamentos;
    assert.equal(lista.length, 4);
    assert.deepEqual(Object.keys(lista[0]).sort(), ['criadoEm', 'id', 'motivo', 'recebidoEm', 'referenciaDias', 'valorCentavos']);
    assert.ok(s.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'pagamento_manual' AND conta_id = 1").get());
    // faturamento só acrescenta (nem por SQL direto)
    assert.throws(() => s.plataforma.prepare('UPDATE pagamentos_manuais SET valor_centavos = 1').run(), /não pode ser alterado/);
    assert.throws(() => s.plataforma.prepare('UPDATE pagamentos_manuais SET conta_id = 2').run(), /não pode ser alterado/);
    assert.throws(() => s.plataforma.prepare('DELETE FROM pagamentos_manuais').run(), /não pode ser apagado/);
  } finally { s.fechar(); }
});

test('troca de e-mail de login: o Super ADM só PEDE; o app aplica, encerra sessões e avisa o e-mail antigo e o novo', async () => {
  const { s, app, fechar } = await ambiente();
  try {
    const { c, confirma } = await logado(s);
    const u = await app.novoUsuario('ana@antigo.com');
    const dono = app.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@antigo.com'").get().id;
    const pedir = async (corpo, id = dono) => { livre(s); return c('POST', `/api/adm/contas/${id}/trocar-email`, { motivo: 'cliente pediu a troca', ...corpo, ...confirma() }); };
    assert.equal((await c('POST', `/api/adm/contas/${dono}/trocar-email`, { novoEmail: 'x@y.com', motivo: 'sem confirmação' })).status, 401);
    for (const corpo of [{ novoEmail: 'sem-arroba' }, { novoEmail: '' }, { novoEmail: 'a@b.com', motivo: '' }]) assert.equal((await pedir(corpo)).status, 400, JSON.stringify(corpo));
    assert.equal((await pedir({ novoEmail: 'x@y.com' }, 999)).status, 404);
    const p = await pedir({ novoEmail: 'Ana@Novo.com' });
    assert.deepEqual([p.status, p.corpo.estado], [202, 'PENDENTE']);
    assert.equal((await pedir({ novoEmail: 'outro@novo.com' })).status, 409, 'só uma troca por vez');
    // nada mudou ainda: quem muda é o app; o Super ADM nunca alcança o e-mail de login
    assert.equal(app.db.prepare('SELECT email FROM usuarios WHERE id = ?').get(dono).email, 'ana@antigo.com');
    assert.ok(!/ana@/i.test(JSON.stringify(s.plataforma.prepare('SELECT * FROM audit_log').all())), 'auditoria sem e-mails');
    livre(s);
    assert.equal((await c('GET', `/api/adm/contas/${dono}/trocas-email`)).corpo.trocas[0].estado, 'PENDENTE');

    const enviados = [];
    const email = { enviar: async (m) => { enviados.push(m); } };
    const depois = new Date(s.relogio.agora.getTime() + 73 * 3_600_000); // passou a carência de 72 h
    const ciclo = async (em) => { await avisarTrocasPendentes({ privado: app.db, plataforma: s.plataforma, email: em, appUrl: 'http://localhost:5173', agora: s.relogio.agora }); return aplicarTrocasEmail({ privado: app.db, plataforma: s.plataforma, email: em, agora: depois }); };
    assert.equal((await u('GET', '/api/me')).status, 200, 'logada antes da troca');
    // CARÊNCIA: antes de 72 h nada é aplicado, mesmo com o aviso enviado ao e-mail antigo
    await avisarTrocasPendentes({ privado: app.db, plataforma: s.plataforma, email, appUrl: 'http://localhost:5173', agora: s.relogio.agora });
    assert.equal(enviados.length, 1);
    assert.equal(enviados[0].para, 'ana@antigo.com');
    assert.match(enviados[0].texto, /#cancelar-troca\/[A-Za-z0-9_-]{43}/);
    assert.ok(!enviados[0].texto.includes('ana@novo.com'));
    assert.deepEqual(await aplicarTrocasEmail({ privado: app.db, plataforma: s.plataforma, email, agora: new Date(s.relogio.agora.getTime() + 71 * 3_600_000) }), { aplicadas: 0, falhas: 0 }, 'dentro da carência');
    assert.equal(app.db.prepare('SELECT email FROM usuarios WHERE id = ?').get(dono).email, 'ana@antigo.com');
    const r = await ciclo(email);
    assert.deepEqual(r, { aplicadas: 1, falhas: 0 });
    assert.equal(app.db.prepare('SELECT email FROM usuarios WHERE id = ?').get(dono).email, 'ana@novo.com');
    assert.equal((await u('GET', '/api/me')).status, 401, 'sessões encerradas');
    assert.deepEqual(enviados.map((m) => m.para).sort(), ['ana@antigo.com', 'ana@antigo.com', 'ana@novo.com']);
    const aviso = enviados.find((m) => m.para === 'ana@antigo.com' && /foi alterado/.test(m.assunto));
    assert.match(aviso.texto, /a@\*\*\*@?novo\.com|a\*\*\*@novo\.com/, 'o aviso ao e-mail antigo mostra o novo mascarado');
    assert.ok(!aviso.texto.includes('ana@novo.com'));
    assert.equal(s.plataforma.prepare('SELECT estado FROM trocas_email').get().estado, 'APLICADA');
    assert.ok(s.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'troca_email_aplicada' AND ator = 'sistema'").get());
    // idempotente
    assert.deepEqual(await ciclo(email), { aplicadas: 0, falhas: 0 });
    assert.equal(enviados.length, 3);
    // entra com o e-mail novo e não mais com o antigo
    assert.equal((await app.entrar('ana@novo.com', '12345678').then((x) => x('GET', '/api/me'))).status, 200);
    assert.equal((await app.entrar('ana@antigo.com', '12345678').then((x) => x('GET', '/api/me'))).status, 401);
    // e-mail já usado por outra conta: falha sem mudar nada
    await app.novoUsuario('ocupado@x.com');
    livre(s);
    await c('POST', `/api/adm/contas/${dono}/trocar-email`, { novoEmail: 'ocupado@x.com', motivo: 'tentativa', ...confirma() });
    const f = await ciclo(email);
    assert.deepEqual(f, { aplicadas: 0, falhas: 1 });
    assert.equal(s.plataforma.prepare("SELECT falha FROM trocas_email WHERE estado = 'FALHOU'").get().falha, 'EMAIL_EM_USO');
    assert.equal(app.db.prepare('SELECT email FROM usuarios WHERE id = ?').get(dono).email, 'ana@novo.com');
    // sem conseguir AVISAR o e-mail antigo, a troca NÃO é aplicada (nunca troca sem avisar); quando o envio volta, aplica
    livre(s);
    await c('POST', `/api/adm/contas/${dono}/trocar-email`, { novoEmail: 'terceiro@novo.com', motivo: 'mais uma', ...confirma() });
    const r3 = await ciclo({ enviar: async () => { throw new Error('smtp caiu'); } });
    assert.equal(r3.aplicadas, 0);
    assert.equal(app.db.prepare('SELECT email FROM usuarios WHERE id = ?').get(dono).email, 'ana@novo.com');
    assert.equal((await ciclo(email)).aplicadas, 1);
    assert.equal(app.db.prepare('SELECT email FROM usuarios WHERE id = ?').get(dono).email, 'terceiro@novo.com');
  } finally { fechar(); }
});
