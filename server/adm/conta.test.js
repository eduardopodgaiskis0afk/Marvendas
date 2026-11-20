import test from 'node:test';
import assert from 'node:assert/strict';
import { EMAIL_OFICIAL, SENHA, USUARIO, subirAdm } from './teste-util.js';
import { codigoDoPasso, passoDe } from './totp.js';
import { conferir } from './senha.js';

const NOVA = 'trem de ferro azul passa 77 vezes';
const livre = (s) => s.adm.exec('DELETE FROM adm_tentativas');

// entra e devolve o cliente com sessão; cada confirmação precisa de um código NOVO (passo seguinte)
async function logado(s) {
  const { cliente } = await s.entrar();
  const confirma = (extra = {}) => { s.avancar(31_000); return { senha: SENHA, codigo: s.codigo(), ...extra }; };
  return { c: cliente, confirma };
}

test('todas as rotas da conta exigem sessão (401 sem cookie)', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    for (const [m, p] of [['GET', '/api/adm/conta'], ['GET', '/api/adm/sessoes'], ['GET', '/api/adm/eventos'], ['DELETE', '/api/adm/sessoes/1'],
      ['POST', '/api/adm/sessoes/encerrar-todas'], ['POST', '/api/adm/conta/usuario'], ['POST', '/api/adm/conta/senha'], ['POST', '/api/adm/conta/email'],
      ['POST', '/api/adm/conta/email/cancelar'], ['POST', '/api/adm/conta/2fa/iniciar'], ['POST', '/api/adm/conta/2fa/confirmar'], ['POST', '/api/adm/conta/chaves/regenerar']]) {
      assert.equal((await c(m, p, m === 'GET' ? undefined : {})).status, 401, `${m} ${p}`);
    }
  } finally { s.fechar(); }
});

test('leitura da conta: dados mascarados e NENHUM segredo (senha, TOTP, chaves, e-mail inteiro)', async () => {
  const s = await subirAdm();
  try {
    const { c } = await logado(s);
    const r = await c('GET', '/api/adm/conta');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.usuario, USUARIO);
    assert.equal(r.corpo.email, 'd***@exemplo.com');
    assert.equal(r.corpo.chaves.restantes, 10);
    const texto = JSON.stringify(r.corpo);
    for (const proibido of [SENHA, EMAIL_OFICIAL, s.segredoTotp, 'senha_hash', '$2', ...s.chaves.map((k) => k.chave.slice(0, 5))]) assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  } finally { s.fechar(); }
});

test('AÇÃO SENSÍVEL exige senha atual + código novo NA requisição (sessão roubada sozinha não muda nada)', async () => {
  const s = await subirAdm();
  try {
    const { c, confirma } = await logado(s);
    const alvo = { novaSenha: NOVA };
    s.avancar(31_000);
    const casos = [{}, { senha: SENHA }, { codigo: s.codigo() }, { senha: 'errada', codigo: s.codigo() }, { senha: SENHA, codigo: '000000' }];
    for (const extra of casos) {
      livre(s);
      const r = await c('POST', '/api/adm/conta/senha', { ...alvo, ...extra });
      assert.equal(r.status, 401, JSON.stringify(Object.keys(extra)));
      assert.match(r.corpo.erro, /Senha ou código incorretos/);
    }
    assert.ok(await conferir(SENHA, s.adm.prepare('SELECT senha_hash FROM adm_usuario').get().senha_hash), 'nada mudou');
    livre(s);
    assert.equal((await c('POST', '/api/adm/conta/senha', { ...alvo, ...confirma() })).status, 200);
  } finally { s.fechar(); }
});

test('confirmações erradas contam no bloqueio (sessão aberta não serve para adivinhar a senha)', async () => {
  const s = await subirAdm();
  try {
    const { c } = await logado(s);
    for (let i = 0; i < 5; i += 1) await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA, senha: `chute ${i}`, codigo: '000000' });
    const r = await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA, senha: SENHA, codigo: s.codigo() });
    assert.equal(r.status, 429);
    assert.ok(r.h.get('retry-after'));
  } finally { s.fechar(); }
});

test('TROCAR SENHA: política forte, derruba as OUTRAS sessões e a antiga morre; alerta enviado', async () => {
  const s = await subirAdm();
  try {
    const { cliente: outra } = await s.entrar();
    const { c, confirma } = await logado(s);
    const fraca = await c('POST', '/api/adm/conta/senha', { novaSenha: 'curta', ...confirma() });
    assert.equal(fraca.status, 400);
    assert.match(fraca.corpo.erro, /pelo menos 14/);
    const ok = await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA, ...confirma() });
    assert.deepEqual([ok.status, ok.corpo.ok, ok.corpo.sessoesEncerradas], [200, true, 1]);
    assert.equal((await outra('GET', '/api/adm/sessao')).corpo.autenticado, false, 'a outra sessão caiu');
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.autenticado, true, 'esta continua');
    s.avancar(31_000);
    const n = s.novoCliente();
    assert.equal((await n('POST', '/api/adm/login', { username: USUARIO, senha: SENHA })).status, 401);
    assert.equal((await n('POST', '/api/adm/login', { username: USUARIO, senha: NOVA })).status, 200);
    await s.esperar();
    assert.ok(s.caixa.some((m) => /Senha do Super ADM alterada/.test(m.assunto)));
  } finally { s.fechar(); }
});

test('TROCAR USUÁRIO: valida e o antigo deixa de entrar', async () => {
  const s = await subirAdm();
  try {
    const { c, confirma } = await logado(s);
    assert.equal((await c('POST', '/api/adm/conta/usuario', { novoUsuario: 'admin', ...confirma() })).status, 400);
    assert.equal((await c('POST', '/api/adm/conta/usuario', { novoUsuario: 'x', ...confirma() })).status, 400);
    assert.equal((await c('POST', '/api/adm/conta/usuario', { novoUsuario: 'novo.dono', ...confirma() })).status, 200);
    s.avancar(31_000);
    const n = s.novoCliente();
    assert.equal((await n('POST', '/api/adm/login', { username: USUARIO, senha: SENHA })).status, 401);
    assert.equal((await n('POST', '/api/adm/login', { username: 'novo.dono', senha: SENHA })).status, 200);
  } finally { s.fechar(); }
});

test('TROCAR E-MAIL: fica pendente 24 h (o atual segue valendo), ambos avisados, dá para cancelar', async () => {
  const s = await subirAdm();
  try {
    const { c, confirma } = await logado(s);
    assert.equal((await c('POST', '/api/adm/conta/email', { novoEmail: 'invalido', ...confirma() })).status, 400);
    assert.equal((await c('POST', '/api/adm/conta/email', { novoEmail: EMAIL_OFICIAL, ...confirma() })).status, 400, 'igual ao atual');
    const ok = await c('POST', '/api/adm/conta/email', { novoEmail: 'Novo@Exemplo.com', ...confirma() });
    assert.equal(ok.status, 200);
    const conta = (await c('GET', '/api/adm/conta')).corpo;
    assert.equal(conta.emailPendente.email, 'n***@exemplo.com');
    assert.equal(s.nucleo.emailAtivo(), EMAIL_OFICIAL, 'o oficial NÃO mudou ainda');
    await s.esperar();
    assert.ok(s.caixa.some((m) => m.para === EMAIL_OFICIAL && /Troca do e-mail oficial/.test(m.assunto)), 'o atual foi avisado');
    assert.ok(s.caixa.some((m) => m.para === 'novo@exemplo.com'), 'o novo foi avisado');

    assert.equal((await c('POST', '/api/adm/conta/email/cancelar', confirma())).status, 200);
    assert.equal((await c('GET', '/api/adm/conta')).corpo.emailPendente, null);
    // pede de novo e deixa vencer: o novo passa a valer
    await c('POST', '/api/adm/conta/email', { novoEmail: 'novo@exemplo.com', ...confirma() });
    s.avancar(24 * 3600 * 1000 + 2000);
    nucleoAplica(s);
    assert.equal(s.nucleo.emailAtivo(), 'novo@exemplo.com');
  } finally { s.fechar(); }
  function nucleoAplica(x) { assert.equal(x.nucleo.aplicarEmailPendenteVencido(), true); }
});

test('RECONFIGURAR 2FA: novo segredo só vale depois do 1º código do app novo; app antigo morre; outras sessões caem', async () => {
  const s = await subirAdm();
  try {
    const { cliente: outra } = await s.entrar();
    const { c, confirma } = await logado(s);
    const ini = await c('POST', '/api/adm/conta/2fa/iniciar', confirma());
    assert.equal(ini.status, 200);
    assert.match(ini.corpo.qr, /^data:image\/png;base64,/);
    const novo = ini.corpo.segredo;
    assert.ok(!JSON.stringify(s.adm.prepare('SELECT * FROM adm_seguranca').all()).includes(novo), 'pendente cifrado');
    assert.equal((await c('GET', '/api/adm/conta')).corpo.dois_fatores.reconfiguracaoPendente, true);

    // antes de confirmar, o app antigo ainda funciona
    s.avancar(31_000);
    assert.equal((await c('POST', '/api/adm/conta/2fa/confirmar', { codigo: '000000' })).status, 400);
    const codNovo = () => codigoDoPasso(novo, passoDe(s.relogio.agora));
    livre(s);
    assert.equal((await c('POST', '/api/adm/conta/2fa/confirmar', { codigo: codNovo() })).status, 200);
    assert.equal((await outra('GET', '/api/adm/sessao')).corpo.autenticado, false);

    s.avancar(31_000);
    const n = s.novoCliente();
    const d = (await n('POST', '/api/adm/login', { username: USUARIO, senha: SENHA })).corpo.desafio;
    assert.equal((await n('POST', '/api/adm/login/2fa', { desafio: d, codigo: s.codigo() })).status, 401, 'app antigo morreu');
    livre(s);
    const d2 = (await n('POST', '/api/adm/login', { username: USUARIO, senha: SENHA })).corpo.desafio;
    assert.equal((await n('POST', '/api/adm/login/2fa', { desafio: d2, codigo: codNovo() })).status, 200, 'app novo entra');
    // sem reconfiguração pendente, confirmar não faz nada
    livre(s);
    assert.equal((await c('POST', '/api/adm/conta/2fa/confirmar', { codigo: codNovo() })).status, 400);
  } finally { s.fechar(); }
});

test('REGENERAR CHAVES: mostra as novas UMA vez, as antigas morrem; só hash guardado', async () => {
  const s = await subirAdm();
  try {
    const { c, confirma } = await logado(s);
    const r = await c('POST', '/api/adm/conta/chaves/regenerar', confirma());
    assert.equal(r.status, 200);
    assert.equal(r.corpo.chaves.length, 10);
    assert.ok(!JSON.stringify(s.adm.prepare('SELECT * FROM adm_chaves_resgate').all()).includes(r.corpo.chaves[0].chave.slice(0, 5)));
    const depois = JSON.stringify((await c('GET', '/api/adm/conta')).corpo);
    assert.ok(!depois.includes(r.corpo.chaves[0].chave), 'a leitura da conta nunca devolve chaves');
    // chave antiga: recusada na recuperação
    s.avancar(31_000);
    const rec = await s.novoCliente()('POST', '/api/adm/recuperar/email-perdido', { chave: s.chaves[0].chave, codigoApp: s.codigo(), novoEmail: 'z@exemplo.com', novaSenha: NOVA });
    assert.equal(rec.status, 400);
  } finally { s.fechar(); }
});

test('SESSÕES: lista com navegador/rede aproximados (sem IP completo, sem token); revogar outra; encerrar TODAS derruba na hora', async () => {
  const s = await subirAdm();
  try {
    const { cliente: outra } = await s.entrar();
    const { c, confirma } = await logado(s);
    const lista = (await c('GET', '/api/adm/sessoes')).corpo.sessoes;
    assert.equal(lista.length, 2);
    assert.equal(lista.filter((x) => x.atual).length, 1);
    const txt = JSON.stringify(lista);
    assert.ok(!txt.includes('127.0.0.1') && !txt.includes('id_hash'));
    assert.match(lista[0].rede, /127\.0\.x\.x/);

    const alheia = lista.find((x) => !x.atual);
    assert.equal((await c('DELETE', `/api/adm/sessoes/${lista.find((x) => x.atual).id}`)).status, 400, 'a própria: use Sair');
    assert.equal((await c('DELETE', '/api/adm/sessoes/abc')).status, 400);
    assert.equal((await c('DELETE', '/api/adm/sessoes/99999')).status, 404);
    assert.equal((await c('DELETE', `/api/adm/sessoes/${alheia.id}`)).status, 200);
    assert.equal((await outra('GET', '/api/adm/sessao')).corpo.autenticado, false, 'revogada na hora');

    const { cliente: terceira } = await s.entrar();
    const todas = await c('POST', '/api/adm/sessoes/encerrar-todas', confirma());
    assert.equal(todas.status, 200);
    assert.ok(todas.corpo.encerradas >= 2);
    for (const x of [c, terceira]) assert.equal((await x('GET', '/api/adm/sessao')).corpo.autenticado, false);
  } finally { s.fechar(); }
});

test('HISTÓRICO acessível só logado e registra as ações da conta', async () => {
  const s = await subirAdm();
  try {
    const { c, confirma } = await logado(s);
    await c('POST', '/api/adm/conta/chaves/regenerar', confirma());
    const ev = (await c('GET', '/api/adm/eventos?limite=20')).corpo.eventos;
    assert.ok(ev.some((e) => e.tipo === 'chaves_regeneradas') && ev.some((e) => e.tipo === 'login_ok'));
    assert.ok(ev.length <= 20);
  } finally { s.fechar(); }
});

test('painel avisa para refazer as chaves depois de usar uma; CSRF: Origin errado → 403', async () => {
  const s = await subirAdm();
  try {
    const { c, confirma } = await logado(s);
    s.adm.prepare('UPDATE adm_seguranca SET forcar_rotacao_chaves = 1 WHERE id = 1').run();
    assert.equal((await c('GET', '/api/adm/conta')).corpo.chaves.refazer, true);
    assert.equal((await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA, ...confirma() }, { Origin: 'https://evil.com' })).status, 403);
  } finally { s.fechar(); }
});
