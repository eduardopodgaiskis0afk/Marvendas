import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularLucro, centavosParaCampo, custosDoFormulario, margemTexto } from './custos.js';

// Mesmos exemplos do servidor (server/custos-plano.test.js): a prévia da tela tem que dar o mesmo resultado.
test('calcularLucro: exemplos do pedido (100−10=90 → 90%; 300−35=265 → 88,3%) e bordas', () => {
  assert.deepEqual(calcularLucro(10000, [{ valorCentavos: 1000 }, { valorCentavos: 0 }]), { custoTotalCentavos: 1000, lucroEstimadoCentavos: 9000, margemPercentual: 90 });
  assert.deepEqual(calcularLucro(30000, [{ valorCentavos: 500 }, { valorCentavos: 2000 }, { valorCentavos: 1000 }]), { custoTotalCentavos: 3500, lucroEstimadoCentavos: 26500, margemPercentual: 88.3 });
  assert.deepEqual(calcularLucro(10000, []), { custoTotalCentavos: 0, lucroEstimadoCentavos: 10000, margemPercentual: 100 });
  assert.deepEqual(calcularLucro(10000, [{ valorCentavos: 15000 }]), { custoTotalCentavos: 15000, lucroEstimadoCentavos: -5000, margemPercentual: -50 });
  assert.deepEqual(calcularLucro(0, [{ valorCentavos: 100 }]), { custoTotalCentavos: 100, lucroEstimadoCentavos: -100, margemPercentual: null });
  assert.equal(calcularLucro(3, [{ valorCentavos: 1 }]).margemPercentual, 66.7);
});

test('custosDoFormulario: ignora linha vazia, converte reais em centavos, valida nome e valor', () => {
  assert.deepEqual(custosDoFormulario([{ nome: 'Revisão', valor: '10,00', descricao: ' mensal ' }, { nome: '', valor: '', descricao: '' }, { nome: 'Outro', valor: '' }]), { custos: [{ nome: 'Revisão', valorCentavos: 1000, descricao: 'mensal' }, { nome: 'Outro', valorCentavos: 0 }] });
  assert.deepEqual(custosDoFormulario([]), { custos: [] });
  assert.match(custosDoFormulario([{ nome: '', valor: '5,00' }]).erro, /nome do custo 1/);
  assert.match(custosDoFormulario([{ nome: 'X', valor: 'abc' }]).erro, /valor válido para “X”/);
  assert.match(custosDoFormulario([{ nome: 'X', valor: '-5' }]).erro, /valor válido/);
  assert.match(custosDoFormulario(Array.from({ length: 21 }, () => ({ nome: 'a', valor: '1' }))).erro, /No máximo 20/);
  assert.equal(custosDoFormulario([{ nome: 'Material', valor: '5,50' }]).custos[0].valorCentavos, 550);
});

test('formatadores: centavos → campo e margem em texto', () => {
  assert.equal(centavosParaCampo(1000), '10,00');
  assert.equal(centavosParaCampo(550), '5,50');
  assert.equal(margemTexto(88.3), '88,3%');
  assert.equal(margemTexto(90), '90%');
  assert.equal(margemTexto(-50), '-50%');
  assert.equal(margemTexto(null), '—');
});
