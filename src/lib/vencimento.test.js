import test from 'node:test';
import assert from 'node:assert/strict';
import { diasAte } from './vencimento.js';

// Hoje = 2026-12-01 (15:00 UTC = 12:00 em São Paulo).
const agora = new Date('2026-12-01T15:00:00Z');
test('diasAte: hoje, futuro, passado, virada de mês/ano e bissexto', () => {
  assert.equal(diasAte('2026-12-01', agora), 0);
  assert.equal(diasAte('2026-12-02', agora), 1);
  assert.equal(diasAte('2026-12-08', agora), 7);
  assert.equal(diasAte('2026-11-30', agora), -1);
  assert.equal(diasAte('2027-01-01', agora), 31);
  assert.equal(diasAte('2028-03-01', new Date('2028-02-28T15:00:00Z')), 2);
});
test('diasAte: usa o dia de São Paulo (02:00 UTC ainda é o dia anterior) e rejeita datas inválidas', () => {
  assert.equal(diasAte('2026-12-02', new Date('2026-12-02T02:00:00Z')), 1);
  for (const ruim of [null, undefined, '', '2026-1-1', '01/12/2026', 5]) assert.equal(diasAte(ruim, agora), null);
});
