import test from 'node:test';
import assert from 'node:assert/strict';
import { ETAPAS, rotuloMotivo } from './mensagens-historico.js';

test('O6: toda etapa do histórico tem rótulo; motivo conhecido vira frase e o desconhecido aparece como código', () => {
  for (const e of ['LIDA', 'ENTREGUE', 'ACEITA', 'PENDENTE', 'FALHOU', 'BLOQUEADA', 'CANCELADA']) assert.ok(ETAPAS[e]?.rotulo, e);
  assert.match(rotuloMotivo('DESLIGADO'), /desligados/);
  assert.match(rotuloMotivo('INCERTO'), /confira/i);
  assert.equal(rotuloMotivo('XPTO'), 'Motivo: XPTO');
});
