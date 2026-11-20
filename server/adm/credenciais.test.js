import test from 'node:test';
import assert from 'node:assert/strict';
import { base32Codificar, base32Decodificar, codigoDoPasso, gerarSegredo, passoDe, uriOtpauth, verificarTotp } from './totp.js';
import { conferir, gerarHash, hashFalso, precisaRehash, validarPolitica } from './senha.js';
import { ALFABETO, conferirChave, formatar, formatoValido, gerarConjunto, normalizar } from './chaves-resgate.js';

// ---------- TOTP: vetores oficiais da RFC 6238 (apêndice B, SHA-1, 8 dígitos) ----------
const SEGREDO_RFC = base32Codificar(Buffer.from('12345678901234567890'));

test('TOTP: vetores oficiais da RFC 6238', () => {
  const casos = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']];
  for (const [segundos, esperado] of casos) {
    assert.equal(codigoDoPasso(SEGREDO_RFC, passoDe(new Date(segundos * 1000)), 8), esperado, `T=${segundos}`);
  }
});

test('base32: ida e volta, e rejeita lixo', () => {
  const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255, 7]);
  assert.deepEqual(base32Decodificar(base32Codificar(bytes)), bytes);
  assert.equal(base32Codificar(Buffer.from('foobar')), 'MZXW6YTBOI'); // RFC 4648
  assert.throws(() => base32Decodificar('abc!def'));
  assert.throws(() => base32Decodificar('1111'));
  const s = gerarSegredo();
  assert.match(s, /^[A-Z2-7]{32}$/);
  assert.notEqual(s, gerarSegredo());
});

test('TOTP: aceita o passo atual e ±1, recusa mais distante', () => {
  const agora = new Date('2026-11-20T12:00:10Z');
  const p = passoDe(agora);
  for (const d of [-1, 0, 1]) {
    assert.equal(verificarTotp(SEGREDO_RFC, codigoDoPasso(SEGREDO_RFC, p + d), { agora }), p + d, `delta ${d}`);
  }
  for (const d of [-2, 2, 10]) {
    assert.equal(verificarTotp(SEGREDO_RFC, codigoDoPasso(SEGREDO_RFC, p + d), { agora }), null, `delta ${d}`);
  }
});

test('TOTP: ANTI-REPLAY — um código já aceito (ou mais antigo) nunca vale de novo', () => {
  const agora = new Date('2026-11-20T12:00:10Z');
  const p = passoDe(agora);
  const codigo = codigoDoPasso(SEGREDO_RFC, p);
  const aceito = verificarTotp(SEGREDO_RFC, codigo, { agora, ultimoPasso: 0 });
  assert.equal(aceito, p);
  assert.equal(verificarTotp(SEGREDO_RFC, codigo, { agora, ultimoPasso: aceito }), null, 'mesmo código de novo');
  // um código de passo ANTERIOR ao último aceito também é recusado
  assert.equal(verificarTotp(SEGREDO_RFC, codigoDoPasso(SEGREDO_RFC, p - 1), { agora, ultimoPasso: aceito }), null);
  // o do próximo passo ainda vale
  assert.equal(verificarTotp(SEGREDO_RFC, codigoDoPasso(SEGREDO_RFC, p + 1), { agora, ultimoPasso: aceito }), p + 1);
});

test('TOTP: formato do código é estrito (só 6 dígitos, tipo string)', () => {
  const agora = new Date('2026-11-20T12:00:10Z');
  const bom = codigoDoPasso(SEGREDO_RFC, passoDe(agora));
  for (const ruim of [123456, null, undefined, ' ' + bom, bom + ' ', bom.slice(1), bom + '0', '12 456', '１２３４５６', ['x'], { toString: () => bom }]) {
    assert.equal(verificarTotp(SEGREDO_RFC, ruim, { agora }), null, String(ruim));
  }
});

test('TOTP: URI para o aplicativo traz segredo, emissor e parâmetros padrão', () => {
  const uri = uriOtpauth({ segredo: 'ABCDEFGH', conta: 'dono' });
  assert.match(uri, /^otpauth:\/\/totp\/Recarga%20ADM%3Adono\?secret=ABCDEFGH&issuer=Recarga%20ADM&algorithm=SHA1&digits=6&period=30$/);
});

// ---------- Senha ----------
test('política de senha: comprimento, comuns, repetição, sequência e derivada do usuário', () => {
  assert.match(validarPolitica('curta123'), /pelo menos 14/);
  assert.match(validarPolitica('a'.repeat(300)), /no máximo/);
  assert.match(validarPolitica('aaaaaaaaaaaaaaaa'), /repetitiva/);
  assert.match(validarPolitica('abababababababab'), /repetitiva/);
  assert.match(validarPolitica('Password-123456'), /comum/);
  assert.match(validarPolitica('SENHA 1234 56789'), /comum/);
  assert.match(validarPolitica('qwertyuiopasdfghjkl'), /comum|sequência/);
  assert.match(validarPolitica('abcdefghijklmnop'), /comum|sequência/);
  assert.match(validarPolitica('9876543210zyxwvu'), /sequência/);
  assert.match(validarPolitica('joaodasilva-2026-x', { proibidos: ['joaodasilva'] }), /usuário ou e-mail/);
  assert.match(validarPolitica('meu\u0000segredo-forte-123'), /controle/);
  assert.equal(validarPolitica(123), 'Senha inválida.');
});

test('política de senha: frases longas e senhas fortes passam', () => {
  assert.equal(validarPolitica('cavalo bateria grampo correto 42'), null);
  assert.equal(validarPolitica('Tr0ca-Esta_Frase#Por-Algo-Seu'), null);
  assert.equal(validarPolitica('açaí com tapioca na terça-feira'), null);
});

test('senha: hash confere, errada não, e TODA a frase conta (sem corte nos 72 bytes do bcrypt)', async () => {
  const longa = 'x'.repeat(80) + 'FIM-A';
  const hash = await gerarHash(longa, 4);
  assert.ok(await conferir(longa, hash));
  assert.equal(await conferir('x'.repeat(80) + 'FIM-B', hash), false, 'diferença depois do byte 72 tem de importar');
  assert.equal(await conferir('outra senha qualquer', hash), false);
  assert.match(hash, /^\$2[aby]\$04\$/);
  assert.ok(precisaRehash(hash, 14));
  assert.equal(precisaRehash(hash, 4), false);
  assert.notEqual(hash, await gerarHash(longa, 4), 'sal aleatório por hash');
});

test('senha: hash falso tem o mesmo custo e nunca confere', async () => {
  const falso = hashFalso(4);
  assert.match(falso, /^\$2[aby]\$04\$/);
  assert.equal(await conferir('qualquer coisa', falso), false);
});

// ---------- Chaves de resgate ----------
test('chaves de resgate: 10 chaves, formato, alfabeto sem ambiguidade, únicas, só hash nas linhas', () => {
  const { chaves, linhas } = gerarConjunto();
  assert.equal(chaves.length, 10);
  assert.equal(linhas.length, 10);
  assert.equal(new Set(chaves.map((c) => c.chave)).size, 10);
  for (const { numero, chave } of chaves) {
    assert.match(chave, /^([A-HJ-NP-Z2-9]{5}-){4}[A-HJ-NP-Z2-9]{5}$/, `chave ${numero}`);
    assert.ok(formatoValido(chave));
  }
  assert.ok(!/[01OI]/.test(ALFABETO));
  // as linhas para gravar NÃO contêm a chave em claro, nem pedaço dela
  const dump = JSON.stringify(linhas);
  for (const { chave } of chaves) {
    for (const trecho of chave.split('-')) assert.ok(!dump.includes(trecho), 'a linha guardada não pode conter trecho da chave');
  }
  assert.deepEqual(Object.keys(linhas[0]).sort(), ['hash', 'numero', 'sal']);
});

test('chaves de resgate: confere a certa (com digitação frouxa) e recusa a errada', () => {
  const { chaves, linhas } = gerarConjunto();
  const alvo = chaves[3];
  assert.equal(conferirChave(alvo.chave, linhas), 4);
  assert.equal(conferirChave(alvo.chave.toLowerCase(), linhas), 4);
  assert.equal(conferirChave(alvo.chave.replaceAll('-', ' '), linhas), 4);
  assert.equal(conferirChave(alvo.chave.replaceAll('-', ''), linhas), 4);
  const errada = alvo.chave.slice(0, -1) + (alvo.chave.endsWith('A') ? 'B' : 'A');
  assert.equal(conferirChave(errada, linhas), null);
  assert.equal(conferirChave('', linhas), null);
  assert.equal(conferirChave(undefined, linhas), null);
  assert.equal(conferirChave('AAAAA-AAAAA-AAAAA-AAAAA-AAAAA', linhas), null);
  assert.equal(conferirChave(alvo.chave, []), null, 'sem linhas ativas nada confere');
  assert.equal(normalizar(' ab-cd '), 'ABCD');
  assert.equal(formatar('A'.repeat(25)), 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA');
});
