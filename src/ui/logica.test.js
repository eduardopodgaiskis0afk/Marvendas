import test from 'node:test';
import assert from 'node:assert/strict';
import { filtrar, normalizar, ordenar, paginar, alternarSelecao } from './tabela.js';
import { alvoDe, caminhoSeguro, casar, relativoDe } from './caminho.js';
import { MENU, itensVisiveis, itemDoCaminho, todosOsItens } from '../painel/menu.js';

// ---------- tabela ----------
const pessoas = [
  { id: 1, nome: 'Ana Silva', valor: 39.9, venc: '2026-12-01' },
  { id: 2, nome: 'bruno lima', valor: 10, venc: '2026-11-20' },
  { id: 3, nome: 'Ângela Dias', valor: 100, venc: null },
  { id: 4, nome: 'Carla Dias', valor: 9.5, venc: '2027-01-05' },
];

test('busca ignora acento, caixa e espaços nas pontas', () => {
  assert.equal(normalizar('  ÂNGELA  '), 'angela');
  const nomes = (t) => filtrar(pessoas, t, (p) => `${p.nome} ${p.valor}`).map((p) => p.id);
  assert.deepEqual(nomes('angela'), [3]);
  assert.deepEqual(nomes('  DIAS '), [3, 4]);
  assert.deepEqual(nomes(''), [1, 2, 3, 4]);
  assert.deepEqual(nomes(undefined), [1, 2, 3, 4]);
  assert.deepEqual(nomes('zzz'), []);
  assert.deepEqual(nomes('39,9'), [], 'não confunde vírgula decimal com texto qualquer');
});

test('ordenar: texto sem acento/caixa, número como número, nulos sempre no fim, estável e sem mutar a entrada', () => {
  const copia = JSON.stringify(pessoas);
  assert.deepEqual(ordenar(pessoas, (p) => p.nome, 'asc').map((p) => p.id), [1, 3, 2, 4], 'Ana < Ângela < bruno < Carla (sem acento nem caixa)');
  assert.deepEqual(ordenar(pessoas, (p) => p.nome, 'desc').map((p) => p.id), [4, 2, 3, 1]);
  assert.deepEqual(ordenar(pessoas, (p) => p.valor, 'asc').map((p) => p.id), [4, 2, 1, 3], 'números: 9,5 < 10 < 39,9 < 100');
  assert.deepEqual(ordenar(pessoas, (p) => p.venc, 'asc').map((p) => p.id), [2, 1, 4, 3], 'nulo no fim');
  assert.deepEqual(ordenar(pessoas, (p) => p.venc, 'desc').map((p) => p.id), [4, 1, 2, 3], 'nulo no fim também em desc');
  const empate = [{ id: 1, k: 1 }, { id: 2, k: 1 }, { id: 3, k: 1 }];
  assert.deepEqual(ordenar(empate, (x) => x.k, 'asc').map((x) => x.id), [1, 2, 3], 'estável');
  assert.equal(JSON.stringify(pessoas), copia);
  assert.deepEqual(ordenar(pessoas, null, 'asc'), pessoas, 'sem coluna: ordem original');
});

test('paginar: limites, página fora do intervalo e totais', () => {
  const lista = Array.from({ length: 15 }, (_, i) => i + 1);
  assert.deepEqual(paginar(lista, 1, 10), { itens: lista.slice(0, 10), total: 15, paginas: 2, pagina: 1, de: 1, ate: 10 });
  assert.deepEqual(paginar(lista, 2, 10).itens, [11, 12, 13, 14, 15]);
  assert.equal(paginar(lista, 99, 10).pagina, 2, 'passou do fim: última página');
  assert.equal(paginar(lista, -3, 10).pagina, 1);
  assert.equal(paginar(lista, 'x', 10).pagina, 1);
  assert.deepEqual(paginar([], 1, 10), { itens: [], total: 0, paginas: 1, pagina: 1, de: 0, ate: 0 });
  assert.equal(paginar(lista, 1, 0).itens.length, 10, 'tamanho inválido: padrão 10');
});

test('seleção em lote: alternar um, alternar a página inteira', () => {
  assert.deepEqual([...alternarSelecao(new Set([1]), 2)], [1, 2]);
  assert.deepEqual([...alternarSelecao(new Set([1, 2]), 2)], [1]);
  assert.deepEqual([...alternarSelecao(new Set([1]), [1, 2, 3], true)], [1, 2, 3], 'marcar todos');
  assert.deepEqual([...alternarSelecao(new Set([1, 2, 3]), [1, 2, 3], false)], [], 'desmarcar todos');
});

// ---------- caminhos ----------
test('caminhoSeguro só aceita caminho interno (nunca outro site)', () => {
  for (const ok of ['/', '/clientes', '/clientes?x=1']) assert.equal(caminhoSeguro(ok), ok);
  for (const ruim of ['//evil.com', 'https://evil.com', 'javascript:alert(1)', '/\\evil.com', '', null, undefined, 5, '/a\nb', '/%0d%0a']) assert.equal(caminhoSeguro(ruim), '/', String(ruim));
  assert.equal(casar('/clientes/', ['/', '/clientes']), '/clientes', 'barra final ignorada');
  assert.equal(casar('/qualquer', ['/', '/clientes']), null);
});

test('prefixo de montagem: soma e remove sem confundir caminhos parecidos nem sair do site', () => {
  assert.equal(relativoDe('/area/clientes', '/area'), '/clientes');
  assert.equal(relativoDe('/area', '/area'), '/');
  assert.equal(relativoDe('/area/', '/area'), '/');
  assert.equal(relativoDe('/arena/clientes', '/area'), '/arena/clientes', 'prefixo só vale em fronteira de segmento');
  assert.equal(relativoDe('/clientes', ''), '/clientes');
  assert.equal(alvoDe('/clientes', '/area'), '/area/clientes');
  assert.equal(alvoDe('/', '/area'), '/area');
  assert.equal(alvoDe('/clientes', ''), '/clientes');
  assert.equal(alvoDe('//evil.com', '/area'), '/area', 'destino externo vira a raiz do prefixo');
  assert.equal(alvoDe('https://evil.com', '/area'), '/area');
});

// ---------- menu ----------
test('menu: ids e caminhos únicos, só caminhos internos, todos os itens pedidos existem', () => {
  const itens = todosOsItens();
  assert.equal(new Set(itens.map((i) => i.id)).size, itens.length);
  assert.equal(new Set(itens.map((i) => i.caminho)).size, itens.length);
  for (const i of itens) assert.equal(caminhoSeguro(i.caminho), i.caminho);
  for (const rotulo of ['Dashboard', 'Clientes', 'Cobranças', 'Despesas', 'WhatsApp', 'Notificações', 'Planos', 'Templates', 'Configurações']) {
    assert.ok(itens.some((i) => i.rotulo === rotulo), `falta o item ${rotulo}`);
  }
  for (const proibido of ['Campanhas', 'Indicações', 'Tutoriais', 'Servidores', 'Revendedores', 'Plataforma']) {
    assert.ok(!itens.some((i) => i.rotulo.includes(proibido)), `${proibido} não pode estar no menu dos compradores`);
  }
  assert.ok(MENU.length >= 1);
});

test('menu por papel: operador só vê o que pode usar; admin vê tudo; papel desconhecido não vê nada além do básico', () => {
  const ids = (u) => itensVisiveis(u).flatMap((g) => g.itens.map((i) => i.id));
  const admin = ids({ papel: 'admin' });
  const operador = ids({ papel: 'operador' });
  assert.ok(operador.length < admin.length);
  for (const so of ['despesas', 'whatsapp', 'templates', 'configuracoes']) { assert.ok(admin.includes(so)); assert.ok(!operador.includes(so), `operador não deve ver ${so}`); }
  for (const comum of ['dashboard', 'clientes']) assert.ok(operador.includes(comum));
  assert.deepEqual(ids({ papel: 'invasor' }), [], 'papel desconhecido: nada');
  assert.deepEqual(ids(null), []);
  // itens extras (ex.: seção da plataforma, que vem de outro módulo) entram como grupo à parte
  const extra = [{ grupo: 'Plataforma', itens: [{ id: 'x', rotulo: 'X', caminho: '/x', icone: null, papeis: ['admin'] }] }];
  assert.ok(itensVisiveis({ papel: 'admin' }, extra).some((g) => g.grupo === 'Plataforma'));
  assert.ok(!itensVisiveis({ papel: 'operador' }, extra).some((g) => g.grupo === 'Plataforma'));
});

test('itemDoCaminho resolve o item ativo (com barra final) e devolve o painel inicial para caminho desconhecido', () => {
  assert.equal(itemDoCaminho('/clientes').id, 'clientes');
  assert.equal(itemDoCaminho('/clientes/').id, 'clientes');
  assert.equal(itemDoCaminho('/').id, 'dashboard');
  assert.equal(itemDoCaminho('/nao-existe'), null);
});

// ---------- gráficos ----------
import { escalaBarras, passoBonito, posicaoY } from './grafico.js';

test('passoBonito: 1, 2, 5, 10 × potência de 10; entradas inválidas viram 1', () => {
  for (const [x, esperado] of [[0.75, 1], [1, 1], [1.2, 2], [2.5, 5], [5, 5], [5.1, 10], [123, 200], [0.003, 0.005]]) assert.equal(passoBonito(x), esperado, String(x));
  for (const ruim of [0, -3, NaN, Infinity, undefined, null, 'x']) assert.equal(passoBonito(ruim), 1, String(ruim));
});

test('escalaBarras: vazia, zeros, positivos e negativos — sem NaN/Infinity e com a grade cobrindo tudo', () => {
  assert.deepEqual(escalaBarras([]), { passo: 1, min: 0, max: 1, ticks: [0, 1] });
  assert.deepEqual(escalaBarras([0, 0, 0]), { passo: 1, min: 0, max: 1, ticks: [0, 1] });
  assert.deepEqual(escalaBarras([3]).ticks, [0, 1, 2, 3]);
  assert.deepEqual(escalaBarras([10]).ticks, [0, 5, 10]);
  const mista = escalaBarras([-7, 3]);
  assert.deepEqual([mista.min, mista.max, mista.passo], [-8, 4, 2]);
  for (const lixo of [[NaN], [Infinity, -Infinity], [undefined, null], [NaN, 5]]) {
    const e = escalaBarras(lixo.map((x) => (typeof x === 'number' ? x : NaN)));
    assert.ok([e.passo, e.min, e.max, ...e.ticks].every(Number.isFinite), JSON.stringify(lixo));
    assert.ok(e.max > e.min);
  }
  const grande = escalaBarras([1_234_567]);
  assert.ok(grande.max >= 1_234_567 && grande.ticks.length <= 6);
});

test('posicaoY: topo, base e valor inválido; nunca NaN', () => {
  const e = escalaBarras([0, 10]);
  assert.equal(posicaoY(10, e, 100), 0);
  assert.equal(posicaoY(0, e, 100), 100);
  assert.equal(posicaoY(5, e, 100), 50);
  assert.equal(posicaoY(NaN, e, 100), 100);
  const n = escalaBarras([-4, 4]);
  assert.equal(posicaoY(0, n, 80), 40);
});
