import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODALIDADES, validarRegra, regraPadrao, proximoVencimento, gerarCalendario, valorProporcional, proximoAposPagamento, politicaPadrao, diasNoMes,
} from './lib/recorrencia.js';
import { hoje, fusoValido, diferencaDias } from './lib/datas.js';

// S1: motor de recorrência PURO (só datas de calendário 'YYYY-MM-DD'). A âncora do dia é o dia PEDIDO (não a data anterior):
// dia 31 vira 28/29/30 nos meses curtos e VOLTA ao 31 no mês seguinte.
const fixa = (dia) => ({ modalidade: 'DATA_FIXA_MENSAL', diaFixo: dia });
const dias = (n) => ({ modalidade: 'INTERVALO_DIAS', intervalo: n });
const meses = (k, dia) => ({ modalidade: 'INTERVALO_MESES', intervalo: k, diaFixo: dia });
const seq = (regra, inicio, n) => gerarCalendario(regra, inicio, n);

test('dias do mês: 28/29/30/31 e bissexto (inclusive séculos)', () => {
  const casos = [[2026, 1, 31], [2026, 2, 28], [2028, 2, 29], [2100, 2, 28], [2000, 2, 29], [2026, 4, 30], [2026, 12, 31]];
  for (const [a, m, d] of casos) assert.equal(diasNoMes(a, m), d, `${a}-${m}`);
});

test('data fixa dia 31: ajusta ao fim do mês curto e VOLTA ao 31 (âncora é o dia pedido)', () => {
  assert.deepEqual(seq(fixa(31), '2026-01-31', 6), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']);
  assert.deepEqual(seq(fixa(31), '2027-12-31', 4), ['2027-12-31', '2028-01-31', '2028-02-29', '2028-03-31']); // 2028 é bissexto
  assert.deepEqual(seq(fixa(30), '2026-01-30', 3), ['2026-01-30', '2026-02-28', '2026-03-30']);
  assert.deepEqual(seq(fixa(29), '2027-01-29', 3), ['2027-01-29', '2027-02-28', '2027-03-29']);
  assert.deepEqual(seq(fixa(29), '2028-01-29', 3), ['2028-01-29', '2028-02-29', '2028-03-29']);
});

test('data fixa dia 10 e virada de ano; primeiro vencimento fora do dia fixo vai para o dia fixo do mês seguinte', () => {
  assert.deepEqual(seq(fixa(10), '2026-11-10', 4), ['2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10']);
  assert.equal(proximoVencimento(fixa(10), '2026-12-15'), '2027-01-10');
  assert.equal(proximoVencimento(fixa(15), '2026-12-10'), '2027-01-15');
});

test('a cada N dias: atravessa mês, ano e bissexto sem deriva', () => {
  assert.deepEqual(seq(dias(30), '2026-12-10', 4), ['2026-12-10', '2027-01-09', '2027-02-08', '2027-03-10']);
  assert.deepEqual(seq(dias(15), '2026-12-20', 4), ['2026-12-20', '2027-01-04', '2027-01-19', '2027-02-03']);
  assert.equal(proximoVencimento(dias(1), '2026-12-31'), '2027-01-01');
  assert.equal(proximoVencimento(dias(365), '2027-03-01'), '2028-02-29'); // 2027-03-01 + 365 dias
  assert.equal(proximoVencimento(dias(7), '2028-02-26'), '2028-03-04');
});

test('a cada M meses: mesmo dia, ajuste de fim de mês e volta à âncora', () => {
  assert.deepEqual(seq(meses(3, 30), '2026-11-30', 4), ['2026-11-30', '2027-02-28', '2027-05-30', '2027-08-30']);
  assert.deepEqual(seq(meses(3, 30), '2027-11-30', 2), ['2027-11-30', '2028-02-29']);
  assert.deepEqual(seq(meses(1, 31), '2026-01-31', 3), ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.deepEqual(seq(meses(12, 29), '2028-02-29', 3), ['2028-02-29', '2029-02-28', '2030-02-28']);
  assert.deepEqual(seq(meses(6, 15), '2026-12-15', 3), ['2026-12-15', '2027-06-15', '2027-12-15']);
});

test('pagamento único: sem próximo vencimento; calendário tem só o primeiro', () => {
  assert.equal(proximoVencimento({ modalidade: 'UNICA' }, '2026-12-10'), null);
  assert.deepEqual(seq({ modalidade: 'UNICA' }, '2026-12-10', 5), ['2026-12-10']);
});

test('personalizada: usa só as datas informadas, em ordem, e acaba quando acabam', () => {
  const regra = { modalidade: 'PERSONALIZADA', datas: ['2026-12-20', '2027-01-05', '2027-03-01'] };
  assert.equal(proximoVencimento(regra, '2026-12-01'), '2026-12-20');
  assert.equal(proximoVencimento(regra, '2026-12-20'), '2027-01-05');
  assert.equal(proximoVencimento(regra, '2027-03-01'), null);
  assert.deepEqual(seq(regra, '2026-12-20', 10), ['2026-12-20', '2027-01-05', '2027-03-01']);
});

// ---- os exemplos do pedido viram testes de ouro ----
test('Cláudia/Yoga: início 01/12/2026, primeiro vencimento 10/12, depois todo dia 10', () => {
  const regra = regraPadrao('DATA_FIXA_MENSAL', '2026-12-10');
  assert.equal(regra.diaFixo, 10);
  assert.deepEqual(seq(regra, '2026-12-10', 4), ['2026-12-10', '2027-01-10', '2027-02-10', '2027-03-10']);
  assert.ok(diferencaDias('2026-12-01', '2026-12-10') > 0, 'o primeiro vencimento é depois do início: nada é cobrado no dia 01');
});

test('clientes A–E do pedido: cada um segue a sua regra, independentes', () => {
  assert.deepEqual(seq(regraPadrao('DATA_FIXA_MENSAL', '2026-12-10'), '2026-12-10', 3), ['2026-12-10', '2027-01-10', '2027-02-10']);          // A
  assert.deepEqual(seq(regraPadrao('DATA_FIXA_MENSAL', '2026-12-15'), '2026-12-15', 3), ['2026-12-15', '2027-01-15', '2027-02-15']);          // B
  assert.deepEqual(seq(regraPadrao('INTERVALO_DIAS', '2026-12-01', 30), '2026-12-01', 3), ['2026-12-01', '2026-12-31', '2027-01-30']);        // C
  assert.deepEqual(seq(regraPadrao('INTERVALO_DIAS', '2026-12-01', 15), '2026-12-01', 4), ['2026-12-01', '2026-12-16', '2026-12-31', '2027-01-15']); // D
  assert.deepEqual(seq(regraPadrao('INTERVALO_MESES', '2026-12-01', 3), '2026-12-01', 3), ['2026-12-01', '2027-03-01', '2027-06-01']);       // E
});

// ---- propriedades (determinístico) ----
function prng(semente) { let s = semente >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }

test('propriedade: data fixa — sempre cresce, 1 mês por passo, dia = min(dia pedido, dias do mês)', () => {
  const r = prng(7);
  for (let i = 0; i < 300; i += 1) {
    const dia = 1 + Math.floor(r() * 31);
    const a = 2024 + Math.floor(r() * 9);
    const m = 1 + Math.floor(r() * 12);
    const inicio = `${a}-${String(m).padStart(2, '0')}-${String(Math.min(dia, diasNoMes(a, m))).padStart(2, '0')}`;
    const lista = seq(fixa(dia), inicio, 40);
    lista.forEach((d, k) => {
      const [aa, mm, dd] = d.split('-').map(Number);
      assert.equal(dd, Math.min(dia, diasNoMes(aa, mm)), `${d} dia ${dia}`);
      if (k > 0) {
        assert.ok(d > lista[k - 1]);
        const [pa, pm] = lista[k - 1].split('-').map(Number);
        assert.equal(aa * 12 + mm, pa * 12 + pm + 1, `${lista[k - 1]} -> ${d}`);
      }
    });
  }
});

test('propriedade: a cada M meses — salta exatamente M meses e respeita a âncora; a cada N dias — diferença exata N', () => {
  const r = prng(99);
  for (let i = 0; i < 200; i += 1) {
    const k = 1 + Math.floor(r() * 12);
    const dia = 1 + Math.floor(r() * 31);
    const inicio = `2026-01-${String(Math.min(dia, 31)).padStart(2, '0')}`;
    const lista = seq(meses(k, dia), inicio, 20);
    lista.forEach((d, j) => {
      const [aa, mm, dd] = d.split('-').map(Number);
      assert.equal(dd, Math.min(dia, diasNoMes(aa, mm)));
      if (j > 0) { const [pa, pm] = lista[j - 1].split('-').map(Number); assert.equal(aa * 12 + mm, pa * 12 + pm + k); }
    });
    const n = 1 + Math.floor(r() * 365);
    const ld = seq(dias(n), '2026-03-31', 30);
    for (let j = 1; j < ld.length; j += 1) assert.equal(diferencaDias(ld[j - 1], ld[j]), n);
  }
});

// ---- validação ----
test('validarRegra: recusa regra inventada, dia/intervalo fora do limite e datas inválidas', () => {
  assert.deepEqual(MODALIDADES, ['DATA_FIXA_MENSAL', 'INTERVALO_DIAS', 'INTERVALO_MESES', 'UNICA', 'PERSONALIZADA']);
  const ruins = [
    null, {}, { modalidade: 'QUINZENAL' }, fixa(0), fixa(32), fixa(1.5), { modalidade: 'DATA_FIXA_MENSAL' },
    dias(0), dias(3651), dias(-1), dias('7'), { modalidade: 'INTERVALO_DIAS' },
    meses(0, 10), meses(25, 10), meses(3, 0), meses(3, 40), { modalidade: 'INTERVALO_MESES', intervalo: 3 },
    { modalidade: 'PERSONALIZADA' }, { modalidade: 'PERSONALIZADA', datas: [] }, { modalidade: 'PERSONALIZADA', datas: ['2026-02-30'] },
    { modalidade: 'PERSONALIZADA', datas: ['2026-12-20', '2026-12-10'] }, { modalidade: 'PERSONALIZADA', datas: ['2026-12-20', '2026-12-20'] },
    { modalidade: 'PERSONALIZADA', datas: Array.from({ length: 61 }, (_, i) => `2030-01-${String((i % 28) + 1).padStart(2, '0')}`) },
  ];
  for (const ruim of ruins) assert.ok(validarRegra(ruim).erro, JSON.stringify(ruim));
  assert.deepEqual(validarRegra(fixa(10)).regra, { modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10 });
  assert.deepEqual(validarRegra({ ...dias(30), lixo: 'x', diaFixo: 5 }).regra, dias(30), 'campos que não pertencem à modalidade são descartados');
  assert.deepEqual(validarRegra({ modalidade: 'UNICA', intervalo: 9 }).regra, { modalidade: 'UNICA' });
});

test('datas inválidas na entrada falham alto (nunca devolvem data falsa)', () => {
  assert.throws(() => proximoVencimento(fixa(10), '2026-02-30'), /inválid/i);
  assert.throws(() => proximoVencimento(dias(10), 'amanhã'), /inválid/i);
  assert.throws(() => gerarCalendario(dias(10), '2026-13-01', 3), /inválid/i);
  assert.throws(() => gerarCalendario(dias(10), '2026-12-01', 0), /quantidade/i);
  assert.throws(() => gerarCalendario(dias(10), '2026-12-01', 500), /quantidade/i);
});

// ---- valor proporcional ----
test('proporcional: valor × dias do período inicial ÷ dias do ciclo, em centavos inteiros', () => {
  // 01/12 → 10/12 = 9 dias de um ciclo mensal (10/12 → 10/01 = 31 dias): 10000 × 9 / 31 = 2903,2 → 2903
  assert.equal(valorProporcional({ valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', regra: fixa(10) }), 2903);
  assert.equal(valorProporcional({ valorCentavos: 10000, inicio: '2026-12-10', primeiroVencimento: '2026-12-10', regra: fixa(10) }), 0, 'começa no vencimento: nada proporcional');
  assert.equal(valorProporcional({ valorCentavos: 9999, inicio: '2026-12-25', primeiroVencimento: '2027-01-10', regra: fixa(10) }), Math.round((9999 * 16) / 31));
  // ciclo de 30 dias fixos
  assert.equal(valorProporcional({ valorCentavos: 3000, inicio: '2026-12-01', primeiroVencimento: '2026-12-16', regra: dias(30) }), 1500);
  // período inicial MAIOR que o ciclo: nunca cobra acima do valor cheio
  assert.equal(valorProporcional({ valorCentavos: 10000, inicio: '2026-10-01', primeiroVencimento: '2026-12-10', regra: fixa(10) }), 10000);
  // pagamento único não tem ciclo: não há proporção a calcular
  assert.throws(() => valorProporcional({ valorCentavos: 100, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', regra: { modalidade: 'UNICA' } }), /ciclo/i);
  assert.throws(() => valorProporcional({ valorCentavos: 100, inicio: '2026-12-11', primeiroVencimento: '2026-12-10', regra: fixa(10) }), /início/i);
  for (const v of [0, 1, 99, 100000, 99_999_999]) {
    const p = valorProporcional({ valorCentavos: v, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', regra: fixa(10) });
    assert.ok(Number.isInteger(p) && p >= 0 && p <= v, `${v} -> ${p}`);
  }
});

// ---- depois de pagar ----
test('depois de pagar: dia fixo mantém o calendário; intervalo recomeça no pagamento quando atrasado', () => {
  assert.equal(politicaPadrao('DATA_FIXA_MENSAL'), 'MANTER_CALENDARIO');
  assert.equal(politicaPadrao('INTERVALO_MESES'), 'MANTER_CALENDARIO');
  assert.equal(politicaPadrao('INTERVALO_DIAS'), 'RECOMECAR_NO_PAGAMENTO');
  // dia fixo 10: pagou atrasado (15/12) o vencimento de 10/12 → próximo continua 10/01
  assert.equal(proximoAposPagamento(fixa(10), { vencimento: '2026-12-10', pagoEm: '2026-12-15' }), '2027-01-10');
  // pagou adiantado: continua de onde parou (não perde dias)
  assert.equal(proximoAposPagamento(fixa(10), { vencimento: '2026-12-10', pagoEm: '2026-12-02' }), '2027-01-10');
  // intervalo de 30 dias: adiantado mantém; atrasado recomeça do dia do pagamento
  assert.equal(proximoAposPagamento(dias(30), { vencimento: '2026-12-10', pagoEm: '2026-12-02' }), '2027-01-09');
  assert.equal(proximoAposPagamento(dias(30), { vencimento: '2026-12-10', pagoEm: '2026-12-15' }), '2027-01-14');
  // política explícita sobrepõe o padrão
  assert.equal(proximoAposPagamento(dias(30), { vencimento: '2026-12-10', pagoEm: '2026-12-15', politica: 'MANTER_CALENDARIO' }), '2027-01-09');
  assert.equal(proximoAposPagamento({ modalidade: 'UNICA' }, { vencimento: '2026-12-10', pagoEm: '2026-12-10' }), null);
  assert.throws(() => proximoAposPagamento(dias(30), { vencimento: '2026-12-10', pagoEm: '2026-12-15', politica: 'QUALQUER' }), /política/i);
});

// ---- fuso da empresa ----
test('fuso da empresa: o "hoje" depende do fuso configurado; fuso inválido é recusado', () => {
  const agora = new Date('2026-12-01T02:00:00Z');
  assert.equal(hoje(agora), '2026-11-30');                                   // padrão: São Paulo (23:00 do dia 30)
  assert.equal(hoje(agora, 'America/Sao_Paulo'), '2026-11-30');
  assert.equal(hoje(agora, 'Asia/Tokyo'), '2026-12-01');
  assert.equal(hoje(agora, 'America/Manaus'), '2026-11-30');
  assert.equal(hoje(new Date('2026-12-01T03:00:00Z'), 'America/Sao_Paulo'), '2026-12-01'); // 00:00 em SP
  assert.equal(fusoValido('America/Sao_Paulo'), true);
  assert.equal(fusoValido('UTC'), true);
  for (const ruim of ['', 'Marte/Olimpo', 'UTC+3', 123, null, undefined, 'a'.repeat(200)]) assert.equal(fusoValido(ruim), false, String(ruim));
  assert.throws(() => hoje(agora, 'Marte/Olimpo'), /fuso/i);
});
