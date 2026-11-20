import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizarContato } from './contato.js';
import { hoje, somarDias, calcularVencimento, diferencaDias, maiorData, novoVencimento } from './datas.js';

const ok = (entrada, esperado) => assert.deepEqual(normalizarContato(entrada), { valor: esperado }, `entrada: ${entrada}`);
const ruim = (entrada) => assert.ok(normalizarContato(entrada).erro, `deveria rejeitar: ${JSON.stringify(entrada)}`);

test('contato vazio vira null', () => {
  for (const v of [undefined, null, '', '   ']) ok(v, null);
});

test('celular BR em vários formatos → E.164', () => {
  for (const v of ['(11) 91234-5678', '11912345678', '11 91234 5678', '011 91234-5678', '+55 11 91234-5678', '5511912345678', '+5511912345678']) {
    ok(v, '+5511912345678');
  }
});

test('fixo BR → E.164', () => {
  ok('(21) 2345-6789', '+552123456789');
  ok('+55 (47) 3333-4444', '+554733334444');
});

test('rejeita DDD inexistente, celular sem 9, fixo começando em 9 e tamanhos errados', () => {
  for (const v of ['(10) 91234-5678', '(20) 91234-5678', '11812345678', '1191234567', '119123456789', '1234', '55', '+55 11 1234']) ruim(v);
});

test('internacional com + segue E.164 (8–15 dígitos, sem 0 inicial)', () => {
  ok('+1 415 555 2671', '+14155552671');
  ok('+351 912 345 678', '+351912345678');
  ruim('+0 123 456 789');
  ruim('+1234567');                 // curto
  ruim('+1234567890123456');        // 16 dígitos
});

test('e-mail: normaliza para minúsculas e valida', () => {
  ok('  Ana@Exemplo.COM ', 'ana@exemplo.com');
  for (const v of ['ana@', '@b.com', 'ana@b', 'a b@c.com', 'a@@b.com']) ruim(v);
});

test('rejeita letras, símbolos, tipos errados e textos enormes', () => {
  for (const v of ['abc', '11 9123-4567 ligar', '11;DROP TABLE', 12345678901, {}, [], true, 'a'.repeat(300) + '@b.com']) ruim(v);
});

test('hoje(): usa o fuso de São Paulo, não UTC', () => {
  // 01:00 UTC de 2026-12-01 ainda é 22:00 do dia 30/11 em São Paulo (UTC-3)
  assert.equal(hoje(new Date('2026-12-01T01:00:00Z')), '2026-11-30');
  // 03:00 UTC já é 00:00 do dia 01/12 em São Paulo
  assert.equal(hoje(new Date('2026-12-01T03:00:00Z')), '2026-12-01');
  assert.equal(hoje(new Date('2026-12-01T02:59:59Z')), '2026-11-30');
});

test('somarDias: virada de mês, ano e fevereiro (bissexto ou não)', () => {
  assert.equal(somarDias('2026-01-31', 30), '2026-03-02');   // 2026 não é bissexto
  assert.equal(somarDias('2028-01-31', 30), '2028-03-01');   // 2028 é bissexto
  assert.equal(somarDias('2026-12-31', 1), '2027-01-01');
  assert.equal(somarDias('2026-03-31', 30), '2026-04-30');
  assert.equal(somarDias('2026-11-20', 0), '2026-11-20');
  assert.equal(somarDias('2026-11-20', 365), '2027-11-20');
  assert.throws(() => somarDias('20/11/2026', 1));
});

test('calcularVencimento: null sem validade; usa a data de São Paulo', () => {
  assert.equal(calcularVencimento(null), null);
  assert.equal(calcularVencimento(undefined), null);
  assert.equal(calcularVencimento(30, new Date('2026-12-01T01:00:00Z')), '2026-12-30'); // hoje em SP = 30/11
});

test('diferencaDias: mês, ano, bissexto e sinal', () => {
  assert.equal(diferencaDias('2026-11-20', '2026-11-23'), 3);
  assert.equal(diferencaDias('2026-11-20', '2026-11-20'), 0);
  assert.equal(diferencaDias('2026-11-20', '2026-11-17'), -3);
  assert.equal(diferencaDias('2026-12-30', '2027-01-02'), 3);
  assert.equal(diferencaDias('2028-02-28', '2028-03-01'), 2);
  assert.equal(diferencaDias('2026-02-28', '2026-03-01'), 1);
  assert.equal(diferencaDias('2026-10-01', '2026-11-01'), 31);
  assert.throws(() => diferencaDias('20/11/2026', '2026-11-20'));
});

test('maiorData compara como texto', () => {
  assert.equal(maiorData('2026-11-20', '2026-12-01'), '2026-12-01');
  assert.equal(maiorData('2027-01-01', '2026-12-31'), '2027-01-01');
  assert.equal(maiorData('2026-11-20', '2026-11-20'), '2026-11-20');
});

test('novoVencimento: antes de vencer continua do vencimento; vencido recomeça de hoje', () => {
  const agora = new Date('2026-11-20T15:00:00Z'); // hoje em SP = 2026-11-20
  assert.equal(novoVencimento('2026-11-22', 30, agora), '2026-12-22');
  assert.equal(novoVencimento('2026-11-20', 30, agora), '2026-12-20');
  assert.equal(novoVencimento('2026-11-15', 30, agora), '2026-12-20');
  assert.equal(novoVencimento('2026-01-31', 30, agora), '2026-12-20');
});

test('novoVencimento: virada de meia-noite usa o dia de São Paulo, não UTC', () => {
  const antes = new Date('2026-11-21T01:00:00Z');  // 22:00 de 20/11 em SP
  const depois = new Date('2026-11-21T03:00:00Z'); // 00:00 de 21/11 em SP
  assert.equal(novoVencimento('2026-11-19', 30, antes), '2026-12-20');
  assert.equal(novoVencimento('2026-11-19', 30, depois), '2026-12-21');
});
