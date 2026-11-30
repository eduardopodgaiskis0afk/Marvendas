import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alternar, alternarTodos, avisoRenovacao, corpoDeVinculo, idsElegiveis, novaOperacao, pedidoDeRenovacao, rotuloEstadoGrupo, rotuloQuantidade, somarDiasIso, statusGeral, textoRemocao } from './clientes-servicos.js';
import { descreverHistorico } from './servicos.js';
import { produtoDaApi } from './adaptadores.js';

test('quantidade de serviços: texto real, nunca um plano único', () => {
  assert.equal(rotuloQuantidade(2), '2 serviços');
  assert.equal(rotuloQuantidade(1), '1 serviço');
  assert.equal(rotuloQuantidade(4), '4 serviços');
  assert.equal(rotuloQuantidade(0), 'Sem serviço');
  assert.equal(rotuloQuantidade(undefined), 'Sem serviço');
});

test('situação geral: o serviço que vence primeiro decide (mesma regra do servidor)', () => {
  assert.equal(statusGeral({ servicosAtivos: 0, diasEfetivos: null }), 'SEM_SERVICO');
  assert.equal(statusGeral({ servicosAtivos: 2, diasEfetivos: null }), 'ATIVO');
  assert.equal(statusGeral({ servicosAtivos: 2, diasEfetivos: -1 }), 'INADIMPLENTE');
  assert.equal(statusGeral({ servicosAtivos: 2, diasEfetivos: 0 }), 'EXPIRA_HOJE');
  assert.equal(statusGeral({ servicosAtivos: 2, diasEfetivos: 9 }), 'ATIVO');
});

test('somar dias em calendário, sem fuso', () => {
  assert.equal(somarDiasIso('2026-12-01', 30), '2026-12-31');
  assert.equal(somarDiasIso('2026-12-31', 1), '2027-01-01');
  assert.equal(somarDiasIso('2028-02-28', 1), '2028-02-29');
  assert.equal(somarDiasIso('lixo', 1), null);
});

const plano = produtoDaApi({ id: 7, nome: 'Aplicativo', valorCentavos: 2500, diasValidade: 30 });

test('vincular: o plano vira um serviço avulso do cliente existente, com valor e vencimento próprios', () => {
  const { corpo, erro } = corpoDeVinculo(plano, '2026-12-01', null);
  assert.equal(erro, undefined);
  assert.equal(corpo.produtoId, 7);
  assert.equal(corpo.nomeServico, 'Aplicativo');
  assert.equal(corpo.valorCentavos, 2500);
  assert.equal(corpo.inicio, '2026-12-01');
  assert.equal(corpo.primeiroVencimento, '2026-12-31', 'sem vencimento informado: hoje + validade do plano');
  assert.equal(corpo.modalidade, 'DATA_FIXA_MENSAL');
  assert.equal(corpo.diaFixo, 31);
});

test('vincular com vencimento informado usa exatamente essa data; sem plano, recusa', () => {
  const r = corpoDeVinculo(plano, '2026-12-01', '2026-12-10');
  assert.equal(r.corpo.primeiroVencimento, '2026-12-10');
  assert.equal(r.corpo.diaFixo, 10);
  assert.equal(corpoDeVinculo(plano, '2026-12-15', '2026-12-10').corpo.inicio, '2026-12-10', 'início nunca depois do primeiro vencimento');
  assert.ok(corpoDeVinculo(undefined, '2026-12-01').erro);
  const unico = corpoDeVinculo(produtoDaApi({ id: 8, nome: 'Setup', valorCentavos: 5000, diasValidade: null }), '2026-12-01', null);
  assert.equal(unico.corpo.modalidade, 'UNICA');
  assert.equal(unico.corpo.primeiroVencimento, '2026-12-01');
});

test('seleção: só elegíveis entram em "todos"; alternar marca e desmarca; repetir limpa', () => {
  const servicos = [{ contratacaoId: 1, elegivel: true }, { contratacaoId: 2, elegivel: false, motivo: 'NAO_ATIVO' }, { contratacaoId: 3, elegivel: true }];
  assert.deepEqual(idsElegiveis(servicos), [1, 3]);
  assert.deepEqual(alternarTodos([], servicos), [1, 3]);
  assert.deepEqual(alternarTodos([1], servicos), [1, 3]);
  assert.deepEqual(alternarTodos([1, 3], servicos), []);
  assert.deepEqual(alternar([1], 3), [1, 3]);
  assert.deepEqual(alternar([1, 3], 1), [3]);
  assert.deepEqual(idsElegiveis(undefined), []);
});

test('operação: cada abertura gera um identificador novo que o servidor aceita (8 a 64 caracteres seguros)', () => {
  const a = novaOperacao();
  const b = novaOperacao();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{8,64}$/);
});

test('estado do grupo: rótulos', () => {
  assert.deepEqual(rotuloEstadoGrupo('PARCIAL'), { texto: 'Parcialmente paga', tom: 'primario' });
  assert.equal(rotuloEstadoGrupo('PAGA').tom, 'sucesso');
  assert.equal(rotuloEstadoGrupo('XYZ').texto, 'XYZ');
});

test('renovação: aviso de antecipada, vence hoje e vencido; pedido certo por origem (nunca renova outros serviços)', () => {
  assert.match(avisoRenovacao({ diasRestantes: 5 }), /antecipada.*5 dias/);
  assert.match(avisoRenovacao({ diasRestantes: 1 }), /1 dia\b/);
  assert.equal(avisoRenovacao({ diasRestantes: 0 }), 'Este serviço vence hoje.');
  assert.match(avisoRenovacao({ diasRestantes: -3 }), /vencido há 3 dias/);
  assert.equal(avisoRenovacao({ diasRestantes: null }), null);
  assert.deepEqual(pedidoDeRenovacao({ id: 9, clienteId: 4, origem: 'MANUAL', versao: 3, proximoVencimento: '2026-12-10' }), { caminho: '/api/contratacoes/9/pagamento', corpo: { versao: 3 } });
  assert.deepEqual(pedidoDeRenovacao({ id: 2, clienteId: 4, origem: 'CLIENTE_LEGADO', versao: 1, proximoVencimento: '2026-12-31' }), { caminho: '/api/clientes/4/renovar', corpo: { vencimentoAtual: '2026-12-31' } });
});

test('remoção: o texto diz o que acontece com serviços, cobranças, pagamentos e dados pessoais', () => {
  const t = textoRemocao(2);
  assert.match(t, /2 serviços ativos.*cancelados/);
  assert.match(textoRemocao(1), /O serviço ativo deste cliente será cancelado/);
  assert.match(t, /Pagamentos e histórico financeiro são preservados/);
  assert.match(t, /30 dias/);
  assert.match(textoRemocao(0), /cobranças pendentes serão canceladas/);
});

test('histórico: a cobrança agrupada aparece legível no serviço', () => {
  const d = descreverHistorico({ acao: 'COBRANCA_GERADA', campo: 'cobranca_agrupada', antes: null, depois: '12', escopo: null, motivo: 'Cobrança agrupada' });
  assert.equal(d.titulo, 'Cobrança agrupada');
  assert.match(d.detalhe, /nº 12/);
});
