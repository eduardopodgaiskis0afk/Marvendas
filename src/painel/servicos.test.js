import assert from 'node:assert/strict';
import { test } from 'node:test';
import { descreverHistorico, formularioDeEdicao, formularioInicial, listaDeDatas, listaDeNumeros, mensagemCobranca, montarAlteracao, montarCorpo, resumoDaRecorrencia, rotuloStatus } from './servicos.js';

const HOJE = '2026-12-01';
const base = () => ({ ...formularioInicial(HOJE), nomeServico: 'Yoga', valor: '100,00' });

test('formulário inicial: início hoje, primeiro vencimento = início, avisos padrão do servidor', () => {
  const f = formularioInicial(HOJE);
  assert.equal(f.inicio, HOJE);
  assert.equal(f.primeiroVencimento, HOJE);
  assert.equal(f.modalidade, 'DATA_FIXA_MENSAL');
  assert.equal(f.periodoInicial, 'INTEGRAL');
});

test('cenário Cláudia: início 01/12, primeiro vencimento 10/12, todo dia 10', () => {
  const r = montarCorpo({ ...base(), primeiroVencimento: '2026-12-10', diaFixo: '10' });
  assert.equal(r.erro, undefined);
  assert.deepEqual(r.corpo, {
    nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', validadeInicio: '2026-12-01', validadeDias: null,
    modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10, periodoInicial: 'INTEGRAL', avisos: { antes: [3, 1], noVencimento: true, apos: [1, 3, 7] },
  });
});

test('dia fixo vazio: usa o dia do primeiro vencimento', () => {
  assert.equal(montarCorpo({ ...base(), primeiroVencimento: '2026-12-15' }).corpo.diaFixo, 15);
});

test('intervalo de dias e de meses mandam só o intervalo', () => {
  const d = montarCorpo({ ...base(), modalidade: 'INTERVALO_DIAS', intervalo: '30' }).corpo;
  assert.equal(d.intervalo, 30);
  assert.equal('diaFixo' in d, false);
  assert.equal(montarCorpo({ ...base(), modalidade: 'INTERVALO_MESES', intervalo: '3' }).corpo.intervalo, 3);
  assert.match(montarCorpo({ ...base(), modalidade: 'INTERVALO_DIAS', intervalo: '' }).erro, /intervalo/i);
  assert.match(montarCorpo({ ...base(), modalidade: 'INTERVALO_DIAS', intervalo: '1.5' }).erro, /intervalo/i);
});

test('pagamento único não manda dia nem intervalo', () => {
  const d = montarCorpo({ ...base(), modalidade: 'UNICA' }).corpo;
  assert.equal('diaFixo' in d, false);
  assert.equal('intervalo' in d, false);
});

test('personalizada: datas em ISO ou DD/MM/AAAA, uma por linha', () => {
  assert.deepEqual(listaDeDatas('10/12/2026\n2027-01-20, 05/02/2027'), ['2026-12-10', '2027-01-20', '2027-02-05']);
  assert.equal(listaDeDatas('31/02/2027'), null);
  assert.equal(listaDeDatas('amanhã'), null);
  assert.deepEqual(listaDeDatas(''), []);
  const f = { ...base(), modalidade: 'PERSONALIZADA', datas: '15/12/2026, 20/01/2027' };
  assert.deepEqual(montarCorpo(f).corpo.datas, ['2026-12-15', '2027-01-20']);
  assert.match(montarCorpo({ ...f, datas: '' }).erro, /data/i);
  assert.match(montarCorpo({ ...f, datas: 'x' }).erro, /data/i);
});

test('valor: reais digitados viram centavos inteiros; inválido é recusado', () => {
  assert.equal(montarCorpo({ ...base(), valor: '29,9' }).corpo.valorCentavos, 2990);
  assert.equal(montarCorpo({ ...base(), valor: '0' }).corpo.valorCentavos, 0);
  assert.match(montarCorpo({ ...base(), valor: 'abc' }).erro, /valor/i);
  assert.match(montarCorpo({ ...base(), valor: '' }).erro, /valor/i);
});

test('nome obrigatório sem plano; com plano pode ficar vazio', () => {
  assert.match(montarCorpo({ ...base(), nomeServico: ' ' }).erro, /nome|plano/i);
  const r = montarCorpo({ ...base(), nomeServico: '', produtoId: '7' });
  assert.equal(r.corpo.produtoId, 7);
  assert.equal('nomeServico' in r.corpo, false);
});

test('datas: primeiro vencimento antes do início é recusado na tela (o servidor recusa de novo)', () => {
  assert.match(montarCorpo({ ...base(), inicio: '2026-12-10', primeiroVencimento: '2026-12-01' }).erro, /antes/i);
  assert.match(montarCorpo({ ...base(), inicio: '' }).erro, /início/i);
});

test('validade e início da validade', () => {
  const d = montarCorpo({ ...base(), validadeDias: '45', validadeInicio: '2026-12-05' }).corpo;
  assert.equal(d.validadeDias, 45);
  assert.equal(d.validadeInicio, '2026-12-05');
  assert.match(montarCorpo({ ...base(), validadeDias: '0' }).erro, /validade/i);
});

test('período inicial: cortesia, proporcional (valor opcional)', () => {
  assert.equal(montarCorpo({ ...base(), periodoInicial: 'CORTESIA' }).corpo.periodoInicial, 'CORTESIA');
  const p = montarCorpo({ ...base(), periodoInicial: 'PROPORCIONAL', valorPrimeiro: '' }).corpo;
  assert.equal('valorPrimeiroCentavos' in p, false);
  assert.equal(montarCorpo({ ...base(), periodoInicial: 'PROPORCIONAL', valorPrimeiro: '33,33' }).corpo.valorPrimeiroCentavos, 3333);
  assert.equal('valorPrimeiroCentavos' in montarCorpo({ ...base(), valorPrimeiro: '33,33' }).corpo, false);
});

test('avisos: lista de números; texto inválido e repetidos são recusados', () => {
  assert.deepEqual(listaDeNumeros('7, 3 1'), [7, 3, 1]);
  assert.deepEqual(listaDeNumeros(''), []);
  assert.equal(listaDeNumeros('7,x'), null);
  assert.equal(listaDeNumeros('0'), null);
  assert.equal(listaDeNumeros('2.5'), null);
  const r = montarCorpo({ ...base(), antes: '7,3,1', apos: '2', noVencimento: false });
  assert.deepEqual(r.corpo.avisos, { antes: [7, 3, 1], noVencimento: false, apos: [2] });
  assert.match(montarCorpo({ ...base(), antes: '3,x' }).erro, /aviso/i);
});

test('plano escolhido preenche os padrões (e só eles)', () => {
  const plano = { id: '4', nome: 'Musculação', valor: 100, diasValidade: 30 };
  const f = formularioInicial(HOJE, plano);
  assert.equal(f.produtoId, '4');
  assert.equal(f.nomeServico, 'Musculação');
  assert.equal(f.valor, '100,00');
  assert.equal(f.validadeDias, '30');
  assert.equal(f.modalidade, 'DATA_FIXA_MENSAL');
  const p15 = formularioInicial(HOJE, { id: '5', nome: 'Dança', valor: 50, diasValidade: 15 });
  assert.equal(p15.modalidade, 'INTERVALO_DIAS');
  assert.equal(p15.intervalo, '15');
  const unico = formularioInicial(HOJE, { id: '6', nome: 'Avulso', valor: 20.5, diasValidade: null });
  assert.equal(unico.modalidade, 'UNICA');
  assert.equal(unico.valor, '20,50');
});

test('resumo e rótulos legíveis', () => {
  assert.equal(resumoDaRecorrencia({ modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10 }), 'Todo dia 10');
  assert.equal(resumoDaRecorrencia({ modalidade: 'INTERVALO_DIAS', intervalo: 30 }), 'A cada 30 dias');
  assert.equal(resumoDaRecorrencia({ modalidade: 'INTERVALO_DIAS', intervalo: 1 }), 'A cada 1 dia');
  assert.equal(resumoDaRecorrencia({ modalidade: 'INTERVALO_MESES', intervalo: 3 }), 'A cada 3 meses');
  assert.equal(resumoDaRecorrencia({ modalidade: 'INTERVALO_MESES', intervalo: 1 }), 'A cada 1 mês');
  assert.equal(resumoDaRecorrencia({ modalidade: 'UNICA' }), 'Pagamento único');
  assert.equal(resumoDaRecorrencia({ modalidade: 'PERSONALIZADA', datas: ['2026-12-10', '2027-01-10'] }), 'Datas personalizadas (2)');
  assert.deepEqual(['AGENDADA', 'ATIVA', 'SUSPENSA', 'CANCELADA', 'ENCERRADA'].map((s) => rotuloStatus(s).texto), ['Agendado', 'Ativo', 'Suspenso', 'Cancelado', 'Encerrado']);
});

// ---- S5b: edição com escopo, histórico legível ----
const servico = () => ({
  id: 9, versao: 3, nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', proximoVencimento: '2026-12-10', validadeDias: 30, modalidade: 'DATA_FIXA_MENSAL',
  diaFixo: 10, intervalo: null, datas: null, avisos: { antes: [3, 1], noVencimento: true, apos: [1, 3, 7] },
});

test('formulário de edição reflete o serviço', () => {
  const f = formularioDeEdicao({ ...servico(), modalidade: 'PERSONALIZADA', datas: ['2027-01-15', '2027-02-20'] });
  assert.equal(f.valor, '100,00');
  assert.equal(f.proximoVencimento, '2026-12-10');
  assert.equal(f.validadeDias, '30');
  assert.equal(f.datas, '15/01/2027, 20/02/2027');
  assert.equal(f.antes, '3, 1');
  assert.equal(f.apos, '1, 3, 7');
  assert.equal(f.noVencimento, true);
});

test('alteração: sem mudança é recusada; manda só o que mudou, com versão e escopo', () => {
  const k = servico();
  assert.match(montarAlteracao(k, formularioDeEdicao(k), 'FUTURAS', '').erro, /nada/i);
  const f = { ...formularioDeEdicao(k), valor: '120,00' };
  assert.deepEqual(montarAlteracao(k, f, 'FUTURAS', '').corpo, { versao: 3, escopo: 'FUTURAS', valorCentavos: 12000 });
  assert.deepEqual(montarAlteracao(k, f, 'PROXIMA', ' desconto ').corpo, { versao: 3, escopo: 'PROXIMA', valorCentavos: 12000, motivo: 'desconto' });
});

test('"só a próxima" vale apenas para valor e vencimento', () => {
  const k = servico();
  const f = { ...formularioDeEdicao(k), valor: '90,00', proximoVencimento: '2026-12-15' };
  assert.deepEqual(montarAlteracao(k, f, 'PROXIMA', '').corpo, { versao: 3, escopo: 'PROXIMA', valorCentavos: 9000, proximoVencimento: '2026-12-15' });
  assert.match(montarAlteracao(k, { ...f, nomeServico: 'Pilates' }, 'PROXIMA', '').erro, /futuras/i);
  assert.match(montarAlteracao(k, { ...f, antes: '5' }, 'PROXIMA', '').erro, /futuras/i);
});

test('alteração da recorrência manda modalidade + o parâmetro certo', () => {
  const k = servico();
  const base2 = formularioDeEdicao(k);
  assert.deepEqual(montarAlteracao(k, { ...base2, modalidade: 'INTERVALO_DIAS', intervalo: '15' }, 'FUTURAS', '').corpo, { versao: 3, escopo: 'FUTURAS', modalidade: 'INTERVALO_DIAS', intervalo: 15 });
  assert.deepEqual(montarAlteracao(k, { ...base2, diaFixo: '20' }, 'FUTURAS', '').corpo, { versao: 3, escopo: 'FUTURAS', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 20 });
  assert.match(montarAlteracao(k, { ...base2, modalidade: 'INTERVALO_MESES', intervalo: '' }, 'FUTURAS', '').erro, /intervalo/i);
  assert.deepEqual(montarAlteracao(k, { ...base2, modalidade: 'PERSONALIZADA', datas: '15/01/2027' }, 'FUTURAS', '').corpo, { versao: 3, escopo: 'FUTURAS', modalidade: 'PERSONALIZADA', datas: ['2027-01-15'] });
});

test('alteração: nome, validade, início e avisos; entradas inválidas', () => {
  const k = servico();
  const b = formularioDeEdicao(k);
  const c = montarAlteracao(k, { ...b, nomeServico: ' Pilates ', validadeDias: '', inicio: '2026-11-30', antes: '7, 3', noVencimento: false }, 'FUTURAS', '').corpo;
  assert.equal(c.nomeServico, 'Pilates');
  assert.equal(c.validadeDias, null);
  assert.equal(c.inicio, '2026-11-30');
  assert.deepEqual(c.avisos, { antes: [7, 3], noVencimento: false, apos: [1, 3, 7] });
  assert.match(montarAlteracao(k, { ...b, valor: 'x' }, 'FUTURAS', '').erro, /valor/i);
  assert.match(montarAlteracao(k, { ...b, nomeServico: '  ' }, 'FUTURAS', '').erro, /nome/i);
  assert.match(montarAlteracao(k, { ...b, proximoVencimento: '' }, 'FUTURAS', '').erro, /vencimento/i);
  assert.match(montarAlteracao(k, { ...b, validadeDias: '0' }, 'FUTURAS', '').erro, /validade/i);
  assert.match(montarAlteracao(k, { ...b, valor: '120,00' }, 'FUTURAS', 'a'.repeat(201)).erro, /motivo/i);
  assert.match(montarAlteracao(k, { ...b, valor: '120,00' }, 'TUDO', '').erro, /próxima|futuras/i);
});

test('histórico legível', () => {
  const d = (h) => descreverHistorico({ id: 1, em: '2026-12-01T10:00:00.000Z', acao: 'ALTERADA', campo: null, antes: null, depois: null, escopo: null, motivo: null, ...h });
  assert.equal(d({ acao: 'CRIADA', depois: JSON.stringify({ modalidade: 'DATA_FIXA_MENSAL', valorCentavos: 10000, primeiroVencimento: '2026-12-10' }) }).titulo, 'Serviço criado');
  const v = d({ campo: 'valor_centavos', antes: '10000', depois: '12000', escopo: 'FUTURAS' });
  assert.equal(v.titulo, 'Valor alterado');
  assert.match(v.detalhe, /R\$\s?100,00 → R\$\s?120,00/);
  assert.match(v.detalhe, /futuras/i);
  assert.match(d({ campo: 'proximo_vencimento', antes: '2026-12-10', depois: '2026-12-15', escopo: 'PROXIMA' }).detalhe, /10\/12\/2026 → 15\/12\/2026/);
  assert.equal(d({ campo: 'valor_proxima_cobranca', antes: null, depois: '9000', escopo: 'PROXIMA' }).titulo, 'Valor só da próxima cobrança');
  assert.equal(d({ acao: 'SUSPENSA', motivo: 'viagem' }).titulo, 'Serviço suspenso');
  assert.match(d({ acao: 'SUSPENSA', motivo: 'viagem' }).detalhe, /viagem/);
  assert.equal(d({ acao: 'REATIVADA' }).titulo, 'Serviço reativado');
  assert.equal(d({ acao: 'CANCELADA' }).titulo, 'Serviço cancelado');
  assert.equal(d({ acao: 'COBRANCA_SUBSTITUIDA', campo: 'cobranca', antes: '5', depois: '6' }).titulo, 'Cobrança substituída');
  assert.equal(d({ campo: 'cobranca:5:valor_centavos', antes: '10000', depois: '9000' }).titulo, 'Cobrança pendente atualizada');
  assert.equal(d({ campo: 'status', antes: 'AGENDADA', depois: 'ATIVA' }).titulo, 'Situação alterada');
  assert.equal(d({ campo: 'campo_desconhecido', antes: 'a', depois: 'b' }).titulo, 'Alteração');
});

test('mensagem sobre o que aconteceu com a cobrança pendente', () => {
  assert.match(mensagemCobranca('atualizada'), /atualizada/i);
  assert.match(mensagemCobranca('substituida'), /substitu/i);
  assert.match(mensagemCobranca('em_revisao'), /revis/i);
  assert.equal(mensagemCobranca('nenhuma'), '');
});

test('plano com recorrência padrão: o formulário usa o padrão do plano (não a dedução pela validade)', () => {
  const f = formularioInicial(HOJE, { id: '8', nome: 'Trimestral', valor: 80, diasValidade: 90, modalidadePadrao: 'INTERVALO_MESES', intervaloPadrao: 3, diaFixoPadrao: 10 });
  assert.deepEqual([f.modalidade, f.intervalo, f.diaFixo, f.validadeDias], ['INTERVALO_MESES', '3', '10', '90']);
  const g = formularioInicial(HOJE, { id: '9', nome: 'Dia 5', valor: 10, diasValidade: 30, modalidadePadrao: 'DATA_FIXA_MENSAL', diaFixoPadrao: 5 });
  assert.deepEqual([g.modalidade, g.diaFixo, g.intervalo], ['DATA_FIXA_MENSAL', '5', '']);
  const h = formularioInicial(HOJE, { id: '9', nome: 'Avulso', valor: 10, diasValidade: 30, modalidadePadrao: 'UNICA' });
  assert.equal(h.modalidade, 'UNICA');
});
