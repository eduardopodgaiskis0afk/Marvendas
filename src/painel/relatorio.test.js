import test from 'node:test';
import assert from 'node:assert/strict';
import { avisoDosFiltros, consultaDoRelatorio, graficoDaSerie, rotuloDoPeriodo, rotuloDoPonto, semMovimento } from './relatorio.js';

test('consultaDoRelatorio: monta a query só com o que foi escolhido', () => {
  assert.equal(consultaDoRelatorio({ periodo: 'mes' }).consulta, 'periodo=mes');
  assert.equal(consultaDoRelatorio({ periodo: 'semana', data: '2026-11-20', produtoId: '7', clienteId: '' }).consulta, 'periodo=semana&data=2026-11-20&produtoId=7');
  assert.equal(consultaDoRelatorio({ periodo: 'personalizado', de: '2026-11-01', ate: '2026-11-30', clienteId: '3' }).consulta, 'periodo=personalizado&de=2026-11-01&ate=2026-11-30&clienteId=3');
  // data de referência só vale para dia/semana/mês/ano; personalizado usa de/ate
  assert.equal(consultaDoRelatorio({ periodo: 'personalizado', data: '2026-11-20', de: '2026-11-01', ate: '2026-11-02' }).consulta.includes('data='), false);
});

test('consultaDoRelatorio: valida o período personalizado antes de chamar a API', () => {
  assert.match(consultaDoRelatorio({ periodo: 'personalizado', de: '', ate: '2026-11-30' }).erro, /datas inicial e final/);
  assert.match(consultaDoRelatorio({ periodo: 'personalizado', de: '2026-12-01', ate: '2026-11-30' }).erro, /depois da final/);
  assert.match(consultaDoRelatorio({ periodo: 'personalizado', de: '2020-01-01', ate: '2026-11-30' }).erro, /1100 dias/);
  assert.match(consultaDoRelatorio({ periodo: 'xyz' }).erro, /Período inválido/);
});

test('rotuloDoPeriodo: dia, intervalo e ano em português', () => {
  assert.equal(rotuloDoPeriodo({ tipo: 'dia', de: '2026-11-20', ate: '2026-11-20' }), '20/11/2026');
  assert.equal(rotuloDoPeriodo({ tipo: 'semana', de: '2026-11-16', ate: '2026-11-22' }), '16/11/2026 a 22/11/2026');
  assert.equal(rotuloDoPeriodo({ tipo: 'mes', de: '2026-11-01', ate: '2026-11-30' }), 'Novembro de 2026');
  assert.equal(rotuloDoPeriodo({ tipo: 'ano', de: '2026-01-01', ate: '2026-12-31' }), '2026');
});

test('rotuloDoPonto: dia vira DD/MM; mês vira MM/AAAA', () => {
  assert.equal(rotuloDoPonto('2026-11-05', 'dia'), '05/11');
  assert.equal(rotuloDoPonto('2026-11', 'mes'), '11/2026');
});

test('graficoDaSerie: só desenha com poucos pontos e nunca devolve NaN', () => {
  const pontos = [{ periodo: '2026-10', recebidoCentavos: 1000, lucroCentavos: 800 }, { periodo: '2026-11', recebidoCentavos: 0, lucroCentavos: -200 }];
  const g = graficoDaSerie({ granularidade: 'mes', pontos });
  assert.deepEqual(g, [{ rotulo: '10/2026', valor: 1000, tom: 'primario' }, { rotulo: '11/2026', valor: 0, tom: 'primario' }]);
  const muitos = { granularidade: 'dia', pontos: Array.from({ length: 30 }, (_, i) => ({ periodo: `2026-11-${String(i + 1).padStart(2, '0')}`, recebidoCentavos: 1, lucroCentavos: 1 })) };
  assert.equal(graficoDaSerie(muitos), null);
});

test('avisoDosFiltros: avisa que filtrar tira as despesas gerais; sem filtro não avisa', () => {
  assert.equal(avisoDosFiltros({ despesasGeraisIncluidas: true }), null);
  assert.match(avisoDosFiltros({ despesasGeraisIncluidas: false }), /despesas gerais não entram/);
});

test('semMovimento: true só quando tudo é zero', () => {
  const zero = { recebidoCentavos: 0, pendenteCentavos: 0, despesasGeraisCentavos: 0, custosServicoCentavos: 0 };
  assert.equal(semMovimento(zero), true);
  assert.equal(semMovimento({ ...zero, pendenteCentavos: 1 }), false);
  assert.equal(semMovimento({ ...zero, despesasGeraisCentavos: 5 }), false);
});
