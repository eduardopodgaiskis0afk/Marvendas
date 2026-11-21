import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBancos } from '../bancos.js';
import { criarCriptoAdm } from './chave-adm.js';
import { criarNucleo } from './nucleo.js';
import { EMAIL_OFICIAL, SENHA, USUARIO, subirAdm } from './teste-util.js';
import crypto from 'node:crypto';

// Modo "só usuário e senha" (ADM_2FA desligado), escolha do dono para a fase de desenvolvimento.
// As defesas que NÃO dependem do segundo fator continuam valendo: senha forte, bloqueio, respostas neutras, sessão curta.
const NOVA = 'trem de ferro azul passa 77 vezes';
const livre = (s) => s.adm.exec('DELETE FROM adm_tentativas');

test('sem 2FA: usuário + senha abrem a sessão direto (cookie estrito, 2 h/20 min), já confirmada; /sessao informa o modo', async () => {
  const s = await subirAdm({ exigir2fa: false });
  try {
    const c = s.novoCliente();
    assert.deepEqual((await c('GET', '/api/adm/sessao')).corpo, { autenticado: false, doisFatores: false });
    const r = await c('POST', '/api/adm/login', { username: USUARIO, senha: SENHA });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.ok, true);
    assert.equal(r.corpo.desafio, undefined, 'não existe segunda etapa');
    assert.match(r.set, /HttpOnly/i); assert.match(r.set, /SameSite=Strict/i);
    const st = (await c('GET', '/api/adm/sessao')).corpo;
    assert.deepEqual([st.autenticado, st.confirmado, st.doisFatores], [true, true, false]);
    s.avancar(21 * 60_000);
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.autenticado, false, 'a sessão continua caindo com 20 min parada');
    await s.esperar();
    assert.ok(s.caixa.some((m) => /Novo acesso/.test(m.assunto)), 'o alerta de novo acesso continua saindo');
  } finally { s.fechar(); }
});

test('sem 2FA: senha errada, usuário errado e conta não configurada seguem NEUTROS e o bloqueio progressivo continua', async () => {
  const s = await subirAdm({ exigir2fa: false });
  const vazio = await subirAdm({ exigir2fa: false, configurar: false });
  try {
    const c = s.novoCliente();
    const respostas = [
      await c('POST', '/api/adm/login', { username: USUARIO, senha: 'senha errada mesmo' }),
      await c('POST', '/api/adm/login', { username: 'outra.pessoa', senha: SENHA }),
      await vazio.novoCliente()('POST', '/api/adm/login', { username: USUARIO, senha: SENHA }),
    ];
    for (const r of respostas) assert.deepEqual([r.status, r.corpo], [401, { erro: 'Usuário ou senha incorretos.' }]);
    for (let i = 0; i < 4; i += 1) await c('POST', '/api/adm/login', { username: USUARIO, senha: `errada ${i}` });
    const barrado = await c('POST', '/api/adm/login', { username: USUARIO, senha: SENHA });
    assert.equal(barrado.status, 429, 'depois de 5 falhas nem a senha certa entra');
    assert.ok(barrado.h.get('retry-after'));
  } finally { s.fechar(); vazio.fechar(); }
});

test('sem 2FA: a rota do código não abre sessão para ninguém (nem com desafio inventado)', async () => {
  const s = await subirAdm({ exigir2fa: false });
  try {
    const c = s.novoCliente();
    for (const corpo of [{ desafio: 'x', codigo: '123456' }, {}, { desafio: 'a'.repeat(43), codigo: '000000' }]) {
      assert.equal((await c('POST', '/api/adm/login/2fa', corpo)).status, 401);
    }
    assert.equal((await c('GET', '/api/adm/sessao')).corpo.autenticado, false);
  } finally { s.fechar(); }
});

test('sem 2FA: ações sensíveis pedem a SENHA atual (sem código); senha errada recusa e conta no bloqueio', async () => {
  const s = await subirAdm({ exigir2fa: false });
  try {
    const c = s.novoCliente();
    await c('POST', '/api/adm/login', { username: USUARIO, senha: SENHA });
    assert.equal((await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA })).status, 401, 'sem a senha atual não muda');
    assert.equal((await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA, senha: 'errada' })).status, 401);
    livre(s);
    const ok = await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA, senha: SENHA });
    assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
    const n = s.novoCliente();
    assert.equal((await n('POST', '/api/adm/login', { username: USUARIO, senha: SENHA })).status, 401, 'a senha antiga morreu');
    assert.equal((await n('POST', '/api/adm/login', { username: USUARIO, senha: NOVA })).status, 200);
    // mudar situação de conta também só com a senha
    await s.plataforma.prepare("INSERT INTO contas (id, nome, status, origem, criada_em) VALUES (7, 'Loja X', 'ATIVO', 'manual', ?)").run(s.relogio.agora.toISOString());
    const st = await n('POST', '/api/adm/contas/7/status', { para: 'DESATIVADO', motivo: 'teste sem 2fa', senha: NOVA });
    assert.equal(st.status, 200, JSON.stringify(st.corpo));
  } finally { s.fechar(); }
});

test('sem 2FA: o login abre o "meu ambiente" na hora (a confirmação do login vale 10 min)', async () => {
  const s = await subirAdm({ exigir2fa: false });
  try {
    s.plataforma.prepare("INSERT INTO contas (id, nome, status, origem, criada_em, uso_proprio) VALUES (1, 'Minha loja', 'ATIVO', 'manual', ?, 1)").run(s.relogio.agora.toISOString());
    const c = s.novoCliente();
    await c('POST', '/api/adm/login', { username: USUARIO, senha: SENHA });
    const r = await c('POST', '/api/adm/meu-ambiente', {});
    assert.equal(r.status, 200);
    assert.match(r.corpo.bilhete, /^p1\./);
    s.avancar(11 * 60_000);
    assert.equal((await c('POST', '/api/adm/meu-ambiente', {})).status, 403, 'passou a janela: pede a senha de novo');
  } finally { s.fechar(); }
});

test('sem 2FA: recuperação passa a depender do e-mail oficial (código de 8 dígitos) — o que o dono aceitou nesta fase', async () => {
  const s = await subirAdm({ exigir2fa: false });
  try {
    const c = s.novoCliente();
    await c('POST', '/api/adm/recuperar/pedir', { email: EMAIL_OFICIAL });
    await s.esperar();
    const codigo = /\n\s+(\d{8})\n/.exec(s.caixa.find((m) => /Código para recuperar/.test(m.assunto)).texto)[1];
    const sem = await c('POST', '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: '00000000', novaSenha: NOVA });
    assert.equal(sem.status, 400, 'código do e-mail errado: recusa');
    livre(s);
    const ok = await c('POST', '/api/adm/recuperar/concluir', { email: EMAIL_OFICIAL, codigoEmail: codigo, novaSenha: NOVA });
    assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
    assert.equal((await s.novoCliente()('POST', '/api/adm/login', { username: USUARIO, senha: NOVA })).status, 200);
  } finally { s.fechar(); }
});

test('com 2FA ligado (padrão dos testes e do código) /sessao informa doisFatores = true', async () => {
  const s = await subirAdm();
  try { assert.deepEqual((await s.novoCliente()('GET', '/api/adm/sessao')).corpo, { autenticado: false, doisFatores: true }); } finally { s.fechar(); }
});

test('instalar sem 2FA: não exige código do aplicativo; com 2FA continua exigindo', async () => {
  const { adm } = abrirBancos({ dir: ':memory:', processo: 'adm' });
  const cripto = criarCriptoAdm({ chave: crypto.randomBytes(32).toString('base64') });
  const nucleo = criarNucleo({ adm, cripto, custo: 4 });
  const base = { username: 'felipe.dono', senha: SENHA, email: EMAIL_OFICIAL, segredoTotp: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' };
  await assert.rejects(() => nucleo.instalar({ ...base, codigoTotp: '' }), /Código de 6 dígitos/);
  const { chaves } = await nucleo.instalar({ ...base, codigoTotp: '', exigirTotp: false });
  assert.equal(chaves.length, 10);
  assert.equal(nucleo.configurado(), true);
});
