import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { lerCsv, montarCsv, escaparCelula } from './lib/csv.js';
import { enumerarRotas } from './rotas-util.js';

// T25: campos novos (notificações, telas, notas, vencimento), CSV seguro (importar/exportar) e exclusão em lote.
// O cliente final NÃO tem login: nenhuma rota de sessão/entrada para "cliente".
const AGORA = new Date('2026-11-20T15:00:00Z');
const relogio = () => AGORA;

async function cenario() {
  const s = await subir(relogio);
  const admin = await s.novoUsuario('ana@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal', diasValidade: 30 });
  return { s, admin, plano };
}
const importar = (u, csv, confirmar = false) => u('POST', '/api/clientes/importar', { csv, confirmar });

test('csv: células que começam com = + - @ tab ou CR ganham apóstrofo (injeção de fórmula) e aspas só quando preciso', () => {
  for (const f of ['=1+1', '+55', '-2', '@SOMA(A1)', '\tx', '\rx']) assert.ok(escaparCelula(f).replace(/^"/, '').startsWith("'"), f);
  assert.equal(escaparCelula('Ana'), 'Ana');
  assert.equal(escaparCelula('a;b'), '"a;b"');
  assert.equal(escaparCelula('diz "oi"'), '"diz ""oi"""');
  assert.equal(escaparCelula(null), '');
});

test('csv: lê aspas, quebras de linha dentro de campo, ; ou , e BOM; ida e volta preserva o conteúdo', () => {
  const texto = montarCsv([['nome', 'notas'], ['Ana', 'linha1\nlinha2; "x"'], ['=cmd', 'ok']]);
  const linhas = lerCsv(texto);
  assert.deepEqual(linhas[0], ['nome', 'notas']);
  assert.equal(linhas[1][1], 'linha1\nlinha2; "x"');
  assert.equal(linhas[2][0], "'=cmd"); // fica neutralizado; quem importa remove o apóstrofo
  assert.deepEqual(lerCsv('﻿a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
});

test('csv: recusa arquivo enorme, byte nulo e aspas sem fechar', () => {
  assert.throws(() => lerCsv('a'.repeat(300_001)), /grande/i);
  assert.throws(() => lerCsv('a;b\n1;\u00002'), /inválido/i);
  assert.throws(() => lerCsv('a;b\n"1;2'), /aspas/i);
});

test('novos campos: notificações, telas, notas e vencimento manual; validação e padrões', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = (await admin('POST', '/api/clientes', { nome: 'Bia', produtoId: plano.id })).corpo;
    assert.equal(c.notificacoes, true); assert.equal(c.telas, null); assert.equal(c.notas, null);
    const r = await admin('POST', '/api/clientes', { nome: 'Caio', produtoId: plano.id, notificacoes: false, telas: 3, notas: 'prefere de manhã', vencimento: '2026-12-05' });
    assert.equal(r.status, 201);
    assert.deepEqual([r.corpo.notificacoes, r.corpo.telas, r.corpo.notas, r.corpo.vencimento], [false, 3, 'prefere de manhã', '2026-12-05']);
    for (const ruim of [{ telas: 0 }, { telas: 100 }, { telas: 1.5 }, { notas: 'x'.repeat(501) }, { notificacoes: 'sim' }, { vencimento: '2026-02-30' }, { vencimento: 'amanhã' }]) {
      assert.equal((await admin('POST', '/api/clientes', { nome: 'Z', produtoId: plano.id, ...ruim })).status, 400, JSON.stringify(ruim));
    }
    const e = await admin('PUT', `/api/clientes/${c.id}`, { nome: 'Bia', produtoId: plano.id, telas: 2, notas: 'ok', notificacoes: false, vencimento: '2027-01-10' });
    assert.deepEqual([e.corpo.telas, e.corpo.notificacoes, e.corpo.vencimento], [2, false, '2027-01-10']);
  } finally { s.fechar(); }
});

test('anonimizar também apaga as notas', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = (await admin('POST', '/api/clientes', { nome: 'Bia', produtoId: plano.id, notas: 'dado pessoal' })).corpo;
    await admin('POST', `/api/clientes/${c.id}/anonimizar`, {});
    assert.equal(s.db.prepare('SELECT notas FROM clientes WHERE id = ?').get(c.id).notas, null);
  } finally { s.fechar(); }
});

test('exportar CSV: só clientes ativos da conta, contato decifrado, fórmulas neutralizadas, só admin', async () => {
  const { s, admin, plano } = await cenario();
  try {
    await criarCliente(admin, plano, { nome: '=HYPERLINK("http://x")', contato: '(11) 91234-5678' });
    const apagado = await criarCliente(admin, plano, { nome: 'Removida' });
    await admin('DELETE', `/api/clientes/${apagado.id}`);
    const outra = await s.novoUsuario('bia@b.com');
    const pOutra = await novoProduto(outra, { nome: 'Outro' });
    await criarCliente(outra, pOutra, { nome: 'Alheio' });

    const resp = await fetch(`${s.base}/api/clientes/csv`, { headers: { Cookie: '' } });
    assert.equal(resp.status, 401);
    // usa o jar do admin via utilitário: o corpo CSV vem como texto, então chamamos pelo helper cru
    const csv = (await admin('GET', '/api/clientes/csv')).texto;
    assert.ok(csv.includes('+5511912345678'));
    assert.ok(csv.includes("'=HYPERLINK"), 'fórmula não neutralizada');
    assert.ok(!csv.includes('Removida') && !csv.includes('Alheio'));
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await op('GET', '/api/clientes/csv')).status, 403);
  } finally { s.fechar(); }
});

test('importar: prévia não grava; confirmar grava só as linhas válidas; mostra o motivo das inválidas', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const csv = [
      'nome;whatsapp;plano;vencimento;notificacoes;telas;notas',
      'Ana;(11) 91234-5678;Mensal;05/12/2026;sim;2;vip',
      'Bruno;;Mensal;;não;;',
      ';(11) 91234-5679;Mensal;;;;',            // sem nome
      'Carla;(11) 91234-5680;Inexistente;;;;',   // plano que não existe
      'Davi;lixo;Mensal;;;;',                    // contato inválido
      'Eva;(11) 91234-5681;Mensal;2026-13-45;;;', // data inválida
    ].join('\n');
    const previa = await importar(admin, csv);
    assert.equal(previa.status, 200);
    assert.deepEqual([previa.corpo.total, previa.corpo.validos, previa.corpo.invalidos], [6, 2, 4]);
    assert.ok(previa.corpo.linhas.filter((l) => !l.ok).every((l) => typeof l.erro === 'string' && l.linha >= 3));
    assert.equal((await admin('GET', '/api/clientes')).corpo.length, 0, 'prévia gravou');

    const r = await importar(admin, csv, true);
    assert.equal(r.corpo.importados, 2);
    const lista = (await admin('GET', '/api/clientes')).corpo;
    const ana = lista.find((c) => c.nome === 'Ana');
    assert.deepEqual([ana.contato, ana.vencimento, ana.notificacoes, ana.telas, ana.notas, ana.produtoId], ['+5511912345678', '2026-12-05', true, 2, 'vip', plano.id]);
    assert.equal(lista.find((c) => c.nome === 'Bruno').notificacoes, false);
    // de novo: o contato da Ana já existe → duplicado, não cria outra
    const de_novo = await importar(admin, 'nome;whatsapp;plano\nAna 2;(11) 91234-5678;Mensal', true);
    assert.equal(de_novo.corpo.importados, 0);
    assert.match(de_novo.corpo.linhas[0].erro, /já cadastrado/i);
  } finally { s.fechar(); }
});

test('importar: remove só o apóstrofo que o export colocou; nunca executa nada; duplicado dentro do arquivo', async () => {
  const { s, admin } = await cenario();
  try {
    const csv = "nome;whatsapp;plano\n'=SOMA(1);(11) 91234-5678;Mensal\nIgual;(11) 91234-5678;Mensal\nNormal 'aspas';;Mensal";
    const r = await importar(admin, csv, true);
    assert.equal(r.corpo.importados, 2);
    const nomes = (await admin('GET', '/api/clientes')).corpo.map((c) => c.nome).sort();
    assert.deepEqual(nomes, ['=SOMA(1)', "Normal 'aspas'"]);
  } finally { s.fechar(); }
});

test('importar: limite de 500 linhas, só admin, cabeçalho obrigatório e atômico', async () => {
  const { s, admin } = await cenario();
  try {
    const muitas = `nome;plano\n${Array.from({ length: 501 }, (_, i) => `C${i};Mensal`).join('\n')}`;
    assert.equal((await importar(admin, muitas, true)).status, 400);
    assert.equal((await importar(admin, 'a;b\n1;2')).status, 400);          // sem colunas nome/plano
    assert.equal((await importar(admin, '')).status, 400);
    assert.equal((await importar(admin, 123)).status, 400);
    const quinhentas = `nome;plano\n${Array.from({ length: 500 }, (_, i) => `C${i};Mensal`).join('\n')}`;
    assert.equal((await importar(admin, quinhentas, true)).corpo.importados, 500);
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await importar(op, 'nome;plano\nX;Mensal', true)).status, 403);
  } finally { s.fechar(); }
});

test('excluir em lote: só da própria conta, até 500, uma transação, e atualiza o uso na plataforma', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const a = await criarCliente(admin, plano, { nome: 'A' });
    const b = await criarCliente(admin, plano, { nome: 'B' });
    const c = await criarCliente(admin, plano, { nome: 'C' });
    const outra = await s.novoUsuario('bia@b.com');
    const alheio = await criarCliente(outra, await novoProduto(outra, { nome: 'P' }), { nome: 'Alheio' });
    const r = await admin('POST', '/api/clientes/excluir-lote', { ids: [a.id, b.id, alheio.id, 99999] });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.excluidos, 2);
    assert.deepEqual((await admin('GET', '/api/clientes')).corpo.map((x) => x.id), [c.id]);
    assert.equal((await outra('GET', '/api/clientes')).corpo.length, 1, 'apagou de outra conta');
    for (const ruim of [{}, { ids: [] }, { ids: 'x' }, { ids: ['a'] }, { ids: Array.from({ length: 501 }, (_, i) => i + 1) }]) {
      assert.equal((await admin('POST', '/api/clientes/excluir-lote', ruim)).status, 400, JSON.stringify(ruim));
    }
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await op('POST', '/api/clientes/excluir-lote', { ids: [c.id] })).status, 403);
  } finally { s.fechar(); }
});

test('o cliente final não tem login: nenhuma rota de entrada/sessão/código de acesso ligada a "cliente"', async () => {
  const { s } = await cenario();
  try {
    const rotas = enumerarRotas(s.app);
    const suspeitas = rotas.filter((r) => /(cliente|titular|assinante)/i.test(r) && /(login|entrar|acesso|sessao|senha|token|codigo)/i.test(r));
    assert.deepEqual(suspeitas, []);
    const colunas = s.db.prepare('PRAGMA table_info(clientes)').all().map((c) => c.name);
    assert.ok(!colunas.some((n) => /(senha|codigo_acesso|login|usuario_acesso)/i.test(n)), `coluna de acesso em clientes: ${colunas}`);
  } finally { s.fechar(); }
});
