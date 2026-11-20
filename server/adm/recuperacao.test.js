import test from 'node:test';
import assert from 'node:assert/strict';
import { MSG_FALHA, MSG_NEUTRA, OTP_MS } from './rotas-recuperacao.js';
import { SENHA, USUARIO, EMAIL_OFICIAL, subirAdm } from './teste-util.js';
import { codigoDoPasso, passoDe } from './totp.js';
import { conferir } from './senha.js';
import { AAD } from './chave-adm.js';

const NOVA = 'trem de ferro azul passa 77 vezes';
const P = (c, caminho, corpo, cab) => c('POST', caminho, corpo, cab);

// pede o código ao e-mail oficial e devolve os 8 dígitos lidos da "caixa de entrada"
async function pedirOtp(s, c, email = EMAIL_OFICIAL) {
  const antes = s.caixa.length;
  const r = await P(c, '/api/adm/recuperar/pedir', { email });
  await s.esperar();
  const nova = s.caixa.slice(antes).find((m) => /Código para recuperar/.test(m.assunto));
  return { r, codigo: nova ? /\n\s+(\d{8})\n/.exec(nova.texto)?.[1] : null, msg: nova };
}
const livre = (s) => s.adm.exec('DELETE FROM adm_tentativas');

test('PEDIR: resposta SEMPRE neutra; só o e-mail oficial recebe o código; limite de 1/min e 5/h', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    const errado = await pedirOtp(s, c, 'outro@exemplo.com');
    const lixo = await P(c, '/api/adm/recuperar/pedir', { email: { x: 1 } });
    const certo = await pedirOtp(s, c);
    for (const r of [errado.r, lixo, certo.r]) assert.deepEqual([r.status, r.corpo], [200, { mensagem: MSG_NEUTRA }]);
    assert.equal(errado.codigo, null, 'e-mail desconhecido não recebe nada');
    assert.match(certo.codigo, /^\d{8}$/);
    assert.equal(certo.msg.para, EMAIL_OFICIAL);
    assert.ok(s.eventos.listar().some((e) => e.tipo === 'recuperacao_pedida_desconhecida'));

    // repetir em menos de 1 minuto: mesma resposta, mas nenhum e-mail novo
    const rep = await pedirOtp(s, c);
    assert.deepEqual(rep.r.corpo, { mensagem: MSG_NEUTRA });
    assert.equal(rep.codigo, null);
    // 5 por hora
    for (let i = 0; i < 6; i += 1) { s.avancar(61_000); await pedirOtp(s, c); }
    assert.ok(s.adm.prepare('SELECT count(*) AS n FROM adm_recuperacoes').get().n <= 5);
  } finally { s.fechar(); }
});

test('o código do e-mail NÃO fica no banco em claro e só o último pedido vale', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    const um = await pedirOtp(s, c);
    s.avancar(61_000);
    const dois = await pedirOtp(s, c);
    assert.ok(!JSON.stringify(s.adm.prepare('SELECT * FROM adm_recuperacoes').all()).includes(um.codigo));
    assert.ok(!JSON.stringify(s.adm.prepare('SELECT * FROM adm_recuperacoes').all()).includes(dois.codigo));
    s.avancar(31_000);
    const r = await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: um.codigo, codigoApp: s.codigo(), novaSenha: NOVA });
    assert.deepEqual([r.status, r.corpo.erro], [400, MSG_FALHA], 'o código anterior foi invalidado');
  } finally { s.fechar(); }
});

test('CONCLUIR com e-mail + código do e-mail + código do app: troca a senha, derruba sessões, antiga morre', async () => {
  const s = await subirAdm();
  try {
    const { cliente: logado } = await s.entrar();
    const c = s.novoCliente();
    const { codigo } = await pedirOtp(s, c);
    s.avancar(31_000);
    const app = s.codigo();
    const ok = await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL.toUpperCase(), codigoEmail: codigo, codigoApp: app, novaSenha: NOVA });
    assert.deepEqual([ok.status, ok.corpo], [200, { ok: true }]);

    assert.equal((await logado('GET', '/api/adm/sessao')).corpo.autenticado, false, 'sessões derrubadas');
    s.avancar(31_000);
    assert.equal((await P(c, '/api/adm/login', { username: USUARIO, senha: SENHA })).status, 401, 'senha antiga morreu');
    assert.equal((await P(c, '/api/adm/login', { username: USUARIO, senha: NOVA })).status, 200, 'a nova entra');
    assert.ok(await conferir(NOVA, s.adm.prepare('SELECT senha_hash FROM adm_usuario').get().senha_hash));

    // replay do mesmo pedido: código do e-mail e do app já foram gastos
    const rep = await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: codigo, codigoApp: app, novaSenha: 'outra senha longa e boa 99' });
    assert.equal(rep.status, 400);
    await s.esperar();
    assert.ok(s.caixa.some((m) => /recuperado/.test(m.assunto)), 'alerta de recuperação');
  } finally { s.fechar(); }
});

test('RECUPERAÇÃO EXIGE OS DOIS FATORES: faltando qualquer um (ou e-mail errado) → falha genérica idêntica', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    const { codigo } = await pedirOtp(s, c);
    s.avancar(31_000);
    const casos = [
      { email: EMAIL_OFICIAL, codigoEmail: codigo, codigoApp: '000000' },          // falta o app
      { email: EMAIL_OFICIAL, codigoEmail: '12345678', codigoApp: s.codigo() },    // falta o e-mail
      { email: 'outro@exemplo.com', codigoEmail: codigo, codigoApp: s.codigo() },  // e-mail errado
      { email: EMAIL_OFICIAL, codigoApp: s.codigo() },                              // sem o código do e-mail
      { email: EMAIL_OFICIAL, codigoEmail: codigo },                                // sem o do app
      { email: EMAIL_OFICIAL, codigoEmail: codigo, codigoApp: s.codigo(), chave: s.chaves[0].chave },
    ];
    for (const caso of casos.slice(0, 5)) {
      livre(s);
      const r = await P(c, '/api/adm/recuperar/concluir', { ...caso, novaSenha: NOVA });
      assert.deepEqual([r.status, r.corpo], [400, { erro: MSG_FALHA }], JSON.stringify(Object.keys(caso)));
    }
    // a chave de resgate NÃO substitui nenhum dos dois neste caminho: sem o código do e-mail, nada feito
    livre(s);
    const comChave = await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, chave: s.chaves[0].chave, codigoApp: s.codigo(), novaSenha: NOVA });
    assert.equal(comChave.status, 400);
    assert.ok(await conferir(SENHA, s.adm.prepare('SELECT senha_hash FROM adm_usuario').get().senha_hash), 'a senha continua a mesma');
  } finally { s.fechar(); }
});

test('código do e-mail: 5 tentativas e morre; expira em 10 min; não serve como 2FA do login', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    const { codigo } = await pedirOtp(s, c);
    s.avancar(31_000);
    for (let i = 0; i < 5; i += 1) { livre(s); await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: '00000000', codigoApp: s.codigo(), novaSenha: NOVA }); }
    livre(s);
    const tarde = await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: codigo, codigoApp: s.codigo(), novaSenha: NOVA });
    assert.equal(tarde.status, 400, 'depois de 5 erros nem o certo vale');

    s.avancar(61_000);
    const novo = await pedirOtp(s, c);
    s.avancar(OTP_MS + 1000);
    livre(s);
    assert.equal((await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: novo.codigo, codigoApp: s.codigo(), novaSenha: NOVA })).status, 400, 'expirado');

    // o código do e-mail jamais vale como segundo fator no login
    const nv = await pedirOtp(s, c);
    s.avancar(31_000);
    const { corpo: { desafio } } = await P(c, '/api/adm/login', { username: USUARIO, senha: SENHA });
    assert.equal((await P(c, '/api/adm/login/2fa', { desafio, codigo: nv.codigo })).status, 401);
  } finally { s.fechar(); }
});

test('senha fraca na recuperação: recusa com o motivo e NÃO gasta o código do e-mail', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    const { codigo } = await pedirOtp(s, c);
    s.avancar(31_000);
    const fraca = await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: codigo, codigoApp: s.codigo(), novaSenha: 'curta' });
    assert.equal(fraca.status, 400);
    assert.match(fraca.corpo.erro, /pelo menos 14/);
    s.avancar(31_000);
    livre(s);
    const ok = await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: codigo, codigoApp: s.codigo(), novaSenha: NOVA });
    assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  } finally { s.fechar(); }
});

test('BLOQUEIO na recuperação: 5 falhas → 429', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    for (let i = 0; i < 5; i += 1) await P(c, '/api/adm/recuperar/concluir', { email: 'x@y.com', codigoEmail: '1', codigoApp: '1', novaSenha: NOVA });
    const r = await P(c, '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: '1', codigoApp: '1', novaSenha: NOVA });
    assert.equal(r.status, 429);
    assert.ok(r.h.get('retry-after'));
  } finally { s.fechar(); }
});

test('PERDI O APP: chave de resgate + código do e-mail → novo 2FA só vale depois do 1º código do app novo', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    const { codigo } = await pedirOtp(s, c);
    const chave = s.chaves[2];

    // sem a chave, ou sem o e-mail: nada
    for (const corpo of [{ email: EMAIL_OFICIAL, chave: 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA', codigoEmail: codigo }, { email: EMAIL_OFICIAL, chave: chave.chave, codigoEmail: '00000000' }, { email: EMAIL_OFICIAL, codigoEmail: codigo }]) {
      livre(s);
      assert.equal((await P(c, '/api/adm/recuperar/app-perdido/iniciar', corpo)).status, 400);
    }
    // (o código do e-mail ganhou tentativas gastas acima; pede outro)
    s.avancar(61_000);
    const { codigo: codigo2 } = await pedirOtp(s, c);
    livre(s);
    const ini = await P(c, '/api/adm/recuperar/app-perdido/iniciar', { email: EMAIL_OFICIAL, chave: chave.chave.toLowerCase(), codigoEmail: codigo2 });
    assert.equal(ini.status, 200, JSON.stringify(ini.corpo));
    assert.match(ini.corpo.uri, /^otpauth:\/\/totp\//);
    assert.match(ini.corpo.qr, /^data:image\/png;base64,/);
    const novoSegredo = ini.corpo.segredo;
    assert.ok(!JSON.stringify(s.adm.prepare('SELECT * FROM adm_recuperacao_tickets').all()).includes(novoSegredo), 'segredo pendente cifrado');

    // enquanto não confirma, o app ANTIGO continua valendo (nada trocou)
    s.avancar(31_000);
    const codNovo = () => codigoDoPasso(novoSegredo, passoDe(s.relogio.agora));
    livre(s);
    const errado = await P(c, '/api/adm/recuperar/app-perdido/concluir', { ticket: ini.corpo.ticket, codigoApp: '000000', novaSenha: NOVA });
    assert.equal(errado.status, 400);
    assert.equal(s.adm.prepare('SELECT count(*) AS n FROM adm_chaves_resgate WHERE usada_em IS NOT NULL').get().n, 0, 'a chave só é gasta na conclusão');

    livre(s);
    const fim = await P(c, '/api/adm/recuperar/app-perdido/concluir', { ticket: ini.corpo.ticket, codigoApp: codNovo(), novaSenha: NOVA });
    assert.equal(fim.status, 200, JSON.stringify(fim.corpo));

    // app antigo morreu; o novo entra; chave gasta; painel pede para refazer as chaves
    s.avancar(31_000);
    const d = (await P(c, '/api/adm/login', { username: USUARIO, senha: NOVA })).corpo.desafio;
    assert.equal((await P(c, '/api/adm/login/2fa', { desafio: d, codigo: s.codigo() })).status, 401, 'app antigo não vale mais');
    livre(s);
    const d2 = (await P(c, '/api/adm/login', { username: USUARIO, senha: NOVA })).corpo.desafio;
    assert.equal((await P(c, '/api/adm/login/2fa', { desafio: d2, codigo: codNovo() })).status, 200, 'app novo entra');
    assert.equal(s.nucleo.lerSeguranca().forcar_rotacao_chaves, 1);
    assert.equal(s.adm.prepare('SELECT usada_em FROM adm_chaves_resgate WHERE numero = 3').get().usada_em !== null, true);

    // a chave gasta e o ticket não servem de novo
    s.avancar(61_000);
    const { codigo: c3 } = await pedirOtp(s, c);
    livre(s);
    assert.equal((await P(c, '/api/adm/recuperar/app-perdido/iniciar', { email: EMAIL_OFICIAL, chave: chave.chave, codigoEmail: c3 })).status, 400);
    assert.equal((await P(c, '/api/adm/recuperar/app-perdido/concluir', { ticket: ini.corpo.ticket, codigoApp: codNovo(), novaSenha: NOVA })).status, 400);
  } finally { s.fechar(); }
});

test('PERDI O E-MAIL: chave de resgate + código do app → novo e-mail oficial; e-mail antigo é avisado', async () => {
  const s = await subirAdm();
  try {
    const c = s.novoCliente();
    s.avancar(31_000);
    const chave = s.chaves[0];
    // só a chave, só o app, ou lixo: nada
    for (const corpo of [{ chave: chave.chave, codigoApp: '000000' }, { chave: 'BBBBB-BBBBB-BBBBB-BBBBB-BBBBB', codigoApp: s.codigo() }, { codigoApp: s.codigo() }]) {
      livre(s);
      assert.equal((await P(c, '/api/adm/recuperar/email-perdido', { ...corpo, novoEmail: 'novo@exemplo.com', novaSenha: NOVA })).status, 400);
    }
    s.avancar(31_000); // os códigos usados acima já foram gastos (anti-replay)
    livre(s);
    const ruim = await P(c, '/api/adm/recuperar/email-perdido', { chave: chave.chave, codigoApp: s.codigo(), novoEmail: 'sem-arroba', novaSenha: NOVA });
    assert.equal(ruim.status, 400);
    assert.match(ruim.corpo.erro, /E-mail oficial inválido/);
    assert.equal(s.adm.prepare('SELECT usada_em FROM adm_chaves_resgate WHERE numero = 1').get().usada_em, null, 'validação falhou: chave intacta');

    s.avancar(31_000);
    livre(s);
    const ok = await P(c, '/api/adm/recuperar/email-perdido', { chave: chave.chave, codigoApp: s.codigo(), novoEmail: 'Novo@Exemplo.com', novaSenha: NOVA });
    assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
    assert.equal(s.nucleo.emailAtivo(), 'novo@exemplo.com');
    await s.esperar();
    assert.ok(s.caixa.some((m) => m.para === EMAIL_OFICIAL && /substituído/.test(m.assunto)), 'e-mail antigo avisado');
    assert.ok(s.caixa.some((m) => m.para === 'novo@exemplo.com' && /recuperado/.test(m.assunto)), 'e-mail novo avisado');
    assert.equal(s.nucleo.lerSeguranca().forcar_rotacao_chaves, 1);

    // chave usada não repete
    s.avancar(31_000);
    livre(s);
    assert.equal((await P(c, '/api/adm/recuperar/email-perdido', { chave: chave.chave, codigoApp: s.codigo(), novoEmail: 'x@exemplo.com', novaSenha: NOVA })).status, 400);
    // o pedido de código agora vai para o e-mail NOVO e o antigo deixou de ser reconhecido
    s.avancar(61_000);
    assert.equal((await pedirOtp(s, c, EMAIL_OFICIAL)).codigo, null);
    assert.match((await pedirOtp(s, c, 'novo@exemplo.com')).codigo, /^\d{8}$/);
  } finally { s.fechar(); }
});

test('REGENERAR chaves: o lote antigo morre na hora; só hash no banco', async () => {
  const s = await subirAdm();
  try {
    const antigas = s.chaves;
    const { chaves } = s.nucleo.regenerarChaves();
    assert.equal(chaves.length, 10);
    assert.equal(s.nucleo.chavesAtivas().length, 10);
    s.avancar(31_000);
    const c = s.novoCliente();
    assert.equal((await P(c, '/api/adm/recuperar/email-perdido', { chave: antigas[0].chave, codigoApp: s.codigo(), novoEmail: 'n@exemplo.com', novaSenha: NOVA })).status, 400, 'chave do lote antigo');
    assert.equal(s.adm.prepare('SELECT count(*) AS n FROM adm_chaves_resgate').get().n, 10, 'lote antigo apagado');
    assert.ok(!JSON.stringify(s.adm.prepare('SELECT * FROM adm_chaves_resgate').all()).includes(chaves[0].chave.slice(0, 5)));
    s.avancar(31_000);
    livre(s);
    assert.equal((await P(c, '/api/adm/recuperar/email-perdido', { chave: chaves[0].chave, codigoApp: s.codigo(), novoEmail: 'n@exemplo.com', novaSenha: NOVA })).status, 200, 'chave do lote novo');
  } finally { s.fechar(); }
});

test('RESGATE NO SERVIDOR (adm:resgate): refaz senha, 2FA, e-mail e chaves; sessões caem', async () => {
  const s = await subirAdm();
  try {
    const { segredoTotp: novoSegredo } = { segredoTotp: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' };
    s.avancar(31_000);
    const codigoNovo = codigoDoPasso(novoSegredo, passoDe(s.relogio.agora));
    const { chaves } = await s.nucleo.resgatarNoServidor({ senha: NOVA, emailNovo: 'resgate@exemplo.com', segredoTotp: novoSegredo, codigoTotp: codigoNovo });
    assert.equal(chaves.length, 10);
    assert.equal(s.nucleo.emailAtivo(), 'resgate@exemplo.com');
    assert.equal(s.cripto.decifrar(s.nucleo.lerSeguranca().totp_cifrado, AAD.totp), novoSegredo);
    await assert.rejects(() => s.nucleo.resgatarNoServidor({ senha: NOVA, segredoTotp: novoSegredo, codigoTotp: '000000' }), /incorreto/);
    await assert.rejects(() => s.nucleo.resgatarNoServidor({ senha: 'curta', segredoTotp: novoSegredo, codigoTotp: codigoDoPasso(novoSegredo, passoDe(s.relogio.agora) + 1) }), /pelo menos 14/);
  } finally { s.fechar(); }
});

test('e-mail pendente (troca pelo painel): só vale para recuperação depois da carência', async () => {
  const s = await subirAdm();
  try {
    const t = s.relogio.agora.getTime();
    s.adm.prepare('UPDATE adm_seguranca SET email_pendente_cifrado = ?, email_pendente_hash = ?, email_pendente_ativa_em = ? WHERE id = 1')
      .run(s.cripto.cifrar('pendente@exemplo.com', AAD.emailPendente), s.cripto.hash('pendente@exemplo.com'), new Date(t + 24 * 3600 * 1000).toISOString());
    const c = s.novoCliente();
    assert.equal((await pedirOtp(s, c, 'pendente@exemplo.com')).codigo, null, 'antes da carência: não vale');
    assert.match((await pedirOtp(s, c, EMAIL_OFICIAL)).codigo ?? '', /^\d{8}$/, 'o antigo ainda vale');
    s.avancar(24 * 3600 * 1000 + 2000);
    assert.match((await pedirOtp(s, c, 'pendente@exemplo.com')).codigo ?? '', /^\d{8}$/, 'depois da carência vale');
    assert.equal((await pedirOtp(s, c, EMAIL_OFICIAL)).codigo, null, 'e o antigo deixou de valer');
  } finally { s.fechar(); }
});

test('recuperação: Origin inválido → 403 e IP fora da lista → 404', async () => {
  const s = await subirAdm();
  try {
    assert.equal((await s.novoCliente()('POST', '/api/adm/recuperar/pedir', { email: EMAIL_OFICIAL }, { Origin: 'https://evil.com' })).status, 403);
  } finally { s.fechar(); }
  const f = await subirAdm({ ipsPermitidos: ['203.0.113.9'] });
  try { assert.equal((await f.novoCliente()('POST', '/api/adm/recuperar/pedir', { email: EMAIL_OFICIAL })).status, 404); } finally { f.fechar(); }
});
