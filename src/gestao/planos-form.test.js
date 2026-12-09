import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_DESCRICOES, adicionarItem, corpoDoForm, editarItem, formDoPlano, moverItem, removerItem } from './planos-form.js';

const PLANO = { nome: 'Plus', descricao: 'Ideal para conversas longas', precoCentavos: 3999, rotuloCobranca: '/mês', textoBotao: 'Assine o Plus', mensagemAdicional: null, funcionalidades: ['A', 'B'], duracaoQtd: 1, duracaoUnidade: 'MESES', limiteClientes: null, ordem: 2, ativo: true, vitrine: true };

test('plano da API vira formulário e volta igual (ida e volta)', () => {
  const f = formDoPlano(PLANO);
  assert.equal(f.preco, '39,99');
  assert.deepEqual(f.itens.map((i) => i.texto), ['A', 'B']);
  assert.notEqual(f.itens[0].id, f.itens[1].id);
  const { corpo } = corpoDoForm(f);
  assert.deepEqual(corpo, { nome: 'Plus', descricao: 'Ideal para conversas longas', precoCentavos: 3999, rotuloCobranca: '/mês', textoBotao: 'Assine o Plus', mensagemAdicional: null, funcionalidades: ['A', 'B'], duracaoQtd: 1, duracaoUnidade: 'MESES', limiteClientes: null, ordem: 2, ativo: true, vitrine: true });
});

test('descrições: adicionar uma a uma, editar, excluir, reordenar; no máximo 8', () => {
  let itens = [];
  itens = adicionarItem(itens);
  itens = editarItem(itens, itens[0].id, 'Conversas ilimitadas');
  itens = adicionarItem(itens);
  itens = editarItem(itens, itens[1].id, 'Mais mensagens');
  assert.deepEqual(itens.map((i) => i.texto), ['Conversas ilimitadas', 'Mais mensagens']);
  itens = moverItem(itens, itens[1].id, -1);
  assert.deepEqual(itens.map((i) => i.texto), ['Mais mensagens', 'Conversas ilimitadas']);
  assert.equal(moverItem(itens, itens[0].id, -1), itens, 'o primeiro não sobe');
  itens = removerItem(itens, itens[0].id);
  assert.deepEqual(itens.map((i) => i.texto), ['Conversas ilimitadas']);
  for (let n = 0; n < 20; n += 1) itens = adicionarItem(itens);
  assert.equal(itens.length, MAX_DESCRICOES);
});

test('validação: nome, preço, descrição em branco; opcionais vazios viram null', () => {
  const base = formDoPlano(PLANO);
  assert.match(corpoDoForm({ ...base, nome: ' ' }).erro, /nome/);
  assert.match(corpoDoForm({ ...base, preco: 'abc' }).erro, /preço/);
  assert.match(corpoDoForm({ ...base, itens: [...base.itens, { id: 'x', texto: '  ' }] }).erro, /em branco/);
  assert.match(corpoDoForm({ ...base, limite: '-1' }).erro, /limite/);
  const r = corpoDoForm({ ...base, mensagemAdicional: '   ', textoBotao: '' });
  assert.equal(r.corpo.mensagemAdicional, null);
  assert.equal(r.corpo.textoBotao, null);
  assert.equal(corpoDoForm({ ...base, mensagemAdicional: 'Já tem um plano?' }).corpo.mensagemAdicional, 'Já tem um plano?');
});

test('plano novo começa vazio (nada pré-cadastrado), com /mês sugerido', () => {
  const f = formDoPlano(null);
  assert.deepEqual([f.nome, f.preco, f.itens.length, f.rotuloCobranca], ['', '', 0, '/mês']);
});
