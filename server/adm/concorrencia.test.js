import test from 'node:test';
import assert from 'node:assert/strict';
import { SENHA, subirAdm } from './teste-util.js';
import { criarVerificacao } from './verificacao.js';
import { codigoDoPasso, passoDe } from './totp.js';
import { ErroSetup } from './nucleo.js';

const NOVA = 'trem de ferro azul passa 77 vezes';

test('compare-and-swap das "fichas" de recuperação: chave, código do e-mail e etapa só podem ser gastos UMA vez', async () => {
  const s = await subirAdm();
  try {
    // chave de resgate (o caminho HTTP já a filtra; aqui provamos a trava do próprio banco numa corrida)
    await s.nucleo.recuperar({ senha: NOVA, chaveNumero: 1 });
    await assert.rejects(() => s.nucleo.recuperar({ senha: NOVA, chaveNumero: 1 }), (e) => e instanceof ErroSetup && /já usada/.test(e.message));

    // código do e-mail
    const t = s.relogio.agora.toISOString();
    const otp = Number(s.adm.prepare("INSERT INTO adm_recuperacoes (sal, otp_hash, criado_em, expira_em) VALUES ('s', 'h', ?, ?)").run(t, t).lastInsertRowid);
    await s.nucleo.recuperar({ senha: NOVA, otpId: otp });
    await assert.rejects(() => s.nucleo.recuperar({ senha: NOVA, otpId: otp }), /já usada/);

    // etapa do "perdi o app"
    const tk = Number(s.adm.prepare("INSERT INTO adm_recuperacao_tickets (token_hash, totp_pendente_cifrado, chave_numero, otp_id, criado_em, expira_em) VALUES ('x', 'x', 2, 1, ?, ?)").run(t, t).lastInsertRowid);
    await s.nucleo.recuperar({ senha: NOVA, ticketId: tk });
    await assert.rejects(() => s.nucleo.recuperar({ senha: NOVA, ticketId: tk }), /já usada/);

    // e uma ficha gasta desfaz a operação inteira (a senha não muda se qualquer ficha falhar)
    const antes = s.adm.prepare('SELECT senha_hash FROM adm_usuario').get().senha_hash;
    await assert.rejects(() => s.nucleo.recuperar({ senha: 'outra frase longa e forte 9999', chaveNumero: 1 }), /já usada/);
    assert.equal(s.adm.prepare('SELECT senha_hash FROM adm_usuario').get().senha_hash, antes);
  } finally { s.fechar(); }
});

test('TOTP: leitura "velha" do último passo (outro processo gastou o código no meio) NÃO deixa o código valer duas vezes', async () => {
  const s = await subirAdm();
  try {
    s.avancar(31_000);
    const velha = s.adm.prepare('SELECT totp_cifrado, totp_ultimo_passo FROM adm_seguranca WHERE id = 1').get(); // foto antes do uso
    const comLeituraVelha = { prepare: (sql) => (/SELECT totp_cifrado, totp_ultimo_passo/.test(sql) ? { get: () => velha } : s.adm.prepare(sql)) };
    const v = criarVerificacao({ adm: comLeituraVelha, cripto: s.cripto, custo: 4, relogio: () => s.relogio.agora });
    const codigo = codigoDoPasso(s.segredoTotp, passoDe(s.relogio.agora));

    assert.equal(s.verificacao.codigo(codigo), true, 'primeiro uso (outro processo)');
    assert.equal(v.codigo(codigo), false, 'o segundo enxerga o passo antigo, mas a troca atômica no banco o barra');
  } finally { s.fechar(); }
});

test('confirmação de ação sensível: senha errada NÃO gasta o código do aplicativo', async () => {
  const s = await subirAdm();
  try {
    const { cliente: c } = await s.entrar();
    s.avancar(31_000);
    const codigo = s.codigo();
    const errada = await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA, senha: 'senha errada mesmo', codigo });
    assert.equal(errada.status, 401);
    s.adm.exec('DELETE FROM adm_tentativas');
    const certa = await c('POST', '/api/adm/conta/senha', { novaSenha: NOVA, senha: SENHA, codigo });
    assert.equal(certa.status, 200, 'o mesmo código ainda valia: quem erra a senha não queima o código do dono');
  } finally { s.fechar(); }
});
