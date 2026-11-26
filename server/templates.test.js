import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto } from './test-utils.js';
import {
  LIMITE_COM_IMAGEM, LIMITE_SEM_IMAGEM, VARIAVEIS, finalidadeValida, listaPadroes, renderizar, resolverTemplate, rotuloFinalidade, validarConteudo,
} from './lib/templates.js';

// T27: modelos de mensagem. Allowlist de variáveis (sem lógica nem HTML), {empresa} obrigatória (o mesmo WhatsApp recebe de
// várias empresas), comprimento no PIOR caso (variáveis no tamanho máximo), resolução plano → conta → padrão do sistema,
// renderização que nunca re-expande o que veio dos dados.
const OK = 'Olá, {nome}! A {empresa} cobra {servico}: {valor}, vence em {data}. Pague: {link_pagamento}';

// ---------- biblioteca ----------
test('finalidades: as conhecidas e as com número (dias antes 1–60, depois 1–90); o resto é recusado', () => {
  for (const f of ['cobranca_manual', 'vencimento_hoje', 'pagamento_confirmado', 'dias_futuro_7', 'dias_futuro_60', 'dias_atraso_1', 'dias_atraso_90']) assert.ok(finalidadeValida(f), f);
  for (const f of ['', 'x', 'dias_futuro_0', 'dias_futuro_61', 'dias_atraso_91', 'dias_futuro_07', 'dias_futuro_', 'DIAS_FUTURO_3', 'cobranca_manual ', 'drop table', null, 5]) assert.equal(finalidadeValida(f), false, String(f));
  assert.equal(rotuloFinalidade('dias_futuro_3'), '3 dias antes do vencimento');
  assert.equal(rotuloFinalidade('dias_futuro_1'), '1 dia antes do vencimento');
  assert.equal(rotuloFinalidade('dias_atraso_2'), '2 dias após o vencimento');
  assert.equal(rotuloFinalidade('vencimento_hoje'), 'No dia do vencimento');
});

test('validar: aceita só as variáveis da lista, exige {empresa}, recusa lógica, HTML e chaves soltas', () => {
  assert.equal(validarConteudo(OK, { comImagem: false }).erro, undefined);
  assert.deepEqual(VARIAVEIS, ['nome', 'servico', 'plano', 'data', 'valor', 'dias_restantes', 'link_pagamento', 'empresa']);
  assert.match(validarConteudo('Oi {nome} {senha} {empresa}', { comImagem: false }).erro, /senha/);
  assert.match(validarConteudo('Oi {nome}', { comImagem: false }).erro, /\{empresa\}/);
  assert.match(validarConteudo('{empresa} {nome} {{valor}}', { comImagem: false }).erro, /chave|variável/i);
  assert.match(validarConteudo('{empresa} {#if nome}x{/if}', { comImagem: false }).erro, /variável|chave/i);
  assert.match(validarConteudo('{empresa} {nome', { comImagem: false }).erro, /chave|variável/i);
  assert.match(validarConteudo('{empresa} nome}', { comImagem: false }).erro, /chave|variável/i);
  assert.match(validarConteudo('{empresa} <b>oi</b>', { comImagem: false }).erro, /HTML|<|>/);
  assert.match(validarConteudo('{empresa} ${nome} {Nome}', { comImagem: false }).erro, /Nome|variável/i);
  assert.match(validarConteudo('   ', { comImagem: false }).erro, /vazi|conte/i);
  assert.match(validarConteudo(undefined, { comImagem: false }).erro, /texto|conte/i);
  assert.match(validarConteudo(12, { comImagem: false }).erro, /texto|conte/i);
  assert.match(validarConteudo('{empresa}\u0000', { comImagem: false }).erro, /caractere/i);
});

test('validar: comprimento no PIOR caso — variáveis valem o tamanho máximo; 1024 com imagem, 4096 sem', () => {
  const base = validarConteudo('{empresa}', { comImagem: false });
  assert.equal(base.piorCaso, 80, '{empresa} ocupa até 80 caracteres');
  assert.equal(validarConteudo('{nome}{empresa}', { comImagem: false }).piorCaso, 180, '{nome} até 100');
  // 1000 caracteres de texto + {empresa} (80) = 1080 > 1024: com imagem não cabe, sem imagem cabe
  const texto = `${'a'.repeat(1000)}{empresa}`;
  assert.match(validarConteudo(texto, { comImagem: true }).erro, /1024/);
  assert.equal(validarConteudo(texto, { comImagem: false }).erro, undefined);
  const justo = `${'a'.repeat(LIMITE_COM_IMAGEM - 80)}{empresa}`;
  assert.equal(validarConteudo(justo, { comImagem: true }).erro, undefined, 'exatamente no limite');
  assert.match(validarConteudo(`${justo}a`, { comImagem: true }).erro, /1024/);
  assert.match(validarConteudo(`${'a'.repeat(LIMITE_SEM_IMAGEM)}{empresa}`, { comImagem: false }).erro, /4096/);
  assert.equal(validarConteudo(`${'a'.repeat(LIMITE_SEM_IMAGEM - 80)}{empresa}`, { comImagem: false }).erro, undefined);
});

test('renderizar: substitui, formata data e valor, e NUNCA re-expande o que veio dos dados nem executa nada', () => {
  const dados = { nome: 'Maria', servico: 'Yoga', plano: 'Mensal', data: '2026-12-10', valorCentavos: 10050, diasRestantes: 3, link: 'https://x.com/p/abc', empresa: 'Academia Alfa' };
  assert.equal(renderizar(OK, dados), 'Olá, Maria! A Academia Alfa cobra Yoga: R$ 100,50, vence em 10/12/2026. Pague: https://x.com/p/abc');
  assert.equal(renderizar('{data}', dados, { formatoData: 'AAAA-MM-DD' }), '2026-12-10');
  assert.equal(renderizar('{data}', dados, { formatoData: 'DD-MM-AAAA' }), '10-12-2026');
  assert.equal(renderizar('{dias_restantes}', { ...dados, diasRestantes: -2 }), '-2');
  // dados hostis: variável dentro do nome, quebra de linha e caracteres de controle
  const hostil = renderizar('{nome} | {empresa}', { ...dados, nome: '{empresa}\r\n\u0007{valor}', empresa: 'Z' });
  assert.equal(hostil, '{empresa} {valor} | Z'.replace(/ {2,}/g, ' '));
  assert.ok([...hostil].every((c) => c.charCodeAt(0) >= 32));
  // valor ausente não vira "undefined"
  assert.equal(renderizar('{nome}{plano}', { nome: 'A' }), 'A');
});

test('padrões do sistema: 13 finalidades, todas válidas, com {empresa}, e cabem com imagem (1024) no pior caso', () => {
  const lista = listaPadroes();
  assert.equal(lista.length, 13);
  assert.deepEqual(lista.map((p) => p.finalidade), ['cobranca_manual', 'dias_futuro_7', 'dias_futuro_5', 'dias_futuro_3', 'dias_futuro_2', 'dias_futuro_1', 'vencimento_hoje', 'dias_atraso_1', 'dias_atraso_2', 'dias_atraso_3', 'dias_atraso_5', 'dias_atraso_7', 'pagamento_confirmado']);
  for (const p of lista) {
    assert.ok(finalidadeValida(p.finalidade));
    assert.equal(validarConteudo(p.conteudo, { comImagem: true }).erro, undefined, p.finalidade);
    assert.ok(p.conteudo.includes('{empresa}'), `${p.finalidade} sem {empresa}`);
    assert.ok(p.rotulo.length > 3);
  }
  assert.ok(!listaPadroes().find((p) => p.finalidade === 'pagamento_confirmado').conteudo.includes('{link_pagamento}'));
  assert.ok(listaPadroes().find((p) => p.finalidade === 'dias_futuro_1').conteudo.includes('amanhã'));
});

// ---------- rotas ----------
async function cenario() {
  const s = await subir();
  const admin = await s.novoUsuario('ana@b.com');
  const plano = await novoProduto(admin, { nome: 'Mensal' });
  const outro = await s.novoUsuario('bia@b.com');
  const planoOutro = await novoProduto(outro, { nome: 'Outro' });
  const dono = (e) => s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get(e).id;
  return { s, admin, plano, outro, planoOutro, donoA: dono('ana@b.com'), donoB: dono('bia@b.com') };
}
const corpo = (extra = {}) => ({ finalidade: 'cobranca_manual', conteudo: OK, comImagem: false, ...extra });

test('rotas: só o admin gerencia; sem login 401; operador 403', async () => {
  const { s, admin } = await cenario();
  try {
    await admin('POST', '/api/equipe', { nome: 'Operador Um', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    for (const [m, c] of [['GET', '/api/templates'], ['POST', '/api/templates'], ['POST', '/api/templates/previa'], ['GET', '/api/templates/resolver?finalidade=cobranca_manual']]) {
      assert.equal((await op(m, c, m === 'GET' ? undefined : corpo())).status, 403, `${m} ${c}`);
    }
    const sem = await s.entrar('x@y.com', 'nada-nada-1');
    assert.equal((await sem('GET', '/api/templates')).status, 401);
  } finally { s.fechar(); }
});

test('listar: traz os do cliente, os padrões do sistema, as variáveis e os limites', async () => {
  const { s, admin } = await cenario();
  try {
    const r = (await admin('GET', '/api/templates')).corpo;
    assert.deepEqual(r.templates, []);
    assert.equal(r.padroes.length, 13);
    assert.deepEqual(r.variaveis, VARIAVEIS);
    assert.deepEqual(r.limites, { comImagem: 1024, semImagem: 4096 });
    assert.ok(r.formatosData.includes('DD/MM/AAAA'));
  } finally { s.fechar(); }
});

test('criar, editar com versão e remover; mesmo (finalidade, plano) duas vezes é 409; plano de outra empresa é recusado', async () => {
  const { s, admin, plano, planoOutro, donoA } = await cenario();
  try {
    const c = await admin('POST', '/api/templates', corpo());
    assert.equal(c.status, 201);
    assert.deepEqual([c.corpo.finalidade, c.corpo.produtoId, c.corpo.comImagem, c.corpo.ativo, c.corpo.versao], ['cobranca_manual', null, false, true, 1]);
    assert.equal(s.db.prepare('SELECT owner_id FROM templates_mensagem WHERE id = ?').get(c.corpo.id).owner_id, donoA);
    assert.equal((await admin('POST', '/api/templates', corpo())).status, 409, 'duplicado geral');
    const porPlano = await admin('POST', '/api/templates', corpo({ produtoId: plano.id }));
    assert.equal(porPlano.status, 201, 'o mesmo propósito para um plano específico é outro modelo');
    assert.equal((await admin('POST', '/api/templates', corpo({ produtoId: plano.id }))).status, 409);
    assert.equal((await admin('POST', '/api/templates', corpo({ produtoId: planoOutro.id, finalidade: 'vencimento_hoje' }))).status, 400, 'plano alheio');
    assert.equal((await admin('POST', '/api/templates', corpo({ produtoId: 99999, finalidade: 'vencimento_hoje' }))).status, 400);
    assert.equal((await admin('POST', '/api/templates', corpo({ finalidade: 'dias_futuro_999' }))).status, 400);
    assert.equal((await admin('POST', '/api/templates', corpo({ conteudo: 'sem empresa', finalidade: 'vencimento_hoje' }))).status, 400);
    assert.equal((await admin('POST', '/api/templates', corpo({ comImagem: 'sim', finalidade: 'vencimento_hoje' }))).status, 400);
    assert.equal((await admin('POST', '/api/templates', [])).status, 400);

    const ed = await admin('PUT', `/api/templates/${c.corpo.id}`, { conteudo: 'Olá {nome}, {empresa} avisa.', comImagem: true, ativo: true, versao: 1 });
    assert.equal(ed.status, 200);
    assert.deepEqual([ed.corpo.versao, ed.corpo.comImagem, ed.corpo.conteudo], [2, true, 'Olá {nome}, {empresa} avisa.']);
    const velha = await admin('PUT', `/api/templates/${c.corpo.id}`, { conteudo: OK, comImagem: false, ativo: true, versao: 1 });
    assert.equal(velha.status, 409);
    assert.equal(velha.corpo.template.versao, 2, 'devolve o estado atual');
    assert.equal((await admin('PUT', `/api/templates/${c.corpo.id}`, { conteudo: OK, comImagem: false, ativo: true })).status, 400, 'versão obrigatória');
    // editar não muda finalidade nem plano (é outro modelo): ignorado
    const so = await admin('PUT', `/api/templates/${c.corpo.id}`, { finalidade: 'vencimento_hoje', produtoId: plano.id, conteudo: OK, comImagem: false, ativo: false, versao: 2 });
    assert.equal(so.status, 200);
    assert.deepEqual([so.corpo.finalidade, so.corpo.produtoId, so.corpo.ativo], ['cobranca_manual', null, false]);

    assert.equal((await admin('DELETE', `/api/templates/${c.corpo.id}`)).status, 204);
    assert.equal((await admin('DELETE', `/api/templates/${c.corpo.id}`)).status, 404);
    assert.equal((await admin('GET', '/api/templates')).corpo.templates.length, 1);
  } finally { s.fechar(); }
});

test('isolamento: outra empresa não vê, não edita, não remove e a lista dela é só dela', async () => {
  const { s, admin, outro } = await cenario();
  try {
    const c = (await admin('POST', '/api/templates', corpo())).corpo;
    assert.deepEqual((await outro('GET', '/api/templates')).corpo.templates, []);
    assert.equal((await outro('PUT', `/api/templates/${c.id}`, { conteudo: OK, comImagem: false, ativo: true, versao: 1 })).status, 404);
    assert.equal((await outro('DELETE', `/api/templates/${c.id}`)).status, 404);
    assert.equal((await admin('GET', '/api/templates')).corpo.templates[0].conteudo, OK);
    // a outra empresa pode ter o MESMO propósito sem conflito
    assert.equal((await outro('POST', '/api/templates', corpo())).status, 201);
    assert.equal((await admin('PUT', '/api/templates/abc', {})).status, 404);
  } finally { s.fechar(); }
});

test('prévia: valida e renderiza com dados fictícios; formato de data escolhido; erros claros', async () => {
  const { s, admin } = await cenario();
  try {
    const r = await admin('POST', '/api/templates/previa', { conteudo: OK, comImagem: false });
    assert.equal(r.status, 200);
    assert.match(r.corpo.texto, /Maria Silva/);
    assert.match(r.corpo.texto, /R\$\s?100,00/);
    assert.match(r.corpo.texto, /10\/12\/2026/);
    assert.equal(r.corpo.tamanho, r.corpo.texto.length);
    assert.ok(r.corpo.piorCaso >= r.corpo.tamanho);
    assert.equal(r.corpo.limite, 4096);
    const iso = (await admin('POST', '/api/templates/previa', { conteudo: '{empresa} {data}', formatoData: 'AAAA-MM-DD' })).corpo;
    assert.match(iso.texto, /2026-12-10/);
    assert.equal((await admin('POST', '/api/templates/previa', { conteudo: '{empresa}', formatoData: 'XX' })).status, 400);
    const ruim = await admin('POST', '/api/templates/previa', { conteudo: 'sem empresa' });
    assert.equal(ruim.status, 400);
    assert.match(ruim.corpo.erro, /\{empresa\}/);
    assert.equal((await admin('POST', '/api/templates/previa', { conteudo: '{empresa}'.padEnd(2000, 'a'), comImagem: true })).status, 400);
  } finally { s.fechar(); }
});

test('resolver: plano+finalidade → finalidade da conta → padrão do sistema (só modelos ativos)', async () => {
  const { s, admin, plano, donoA } = await cenario();
  try {
    const rota = async (f, p) => (await admin('GET', `/api/templates/resolver?finalidade=${f}${p ? `&produtoId=${p}` : ''}`)).corpo;
    assert.equal((await rota('cobranca_manual', plano.id)).origem, 'PADRAO');
    const geral = (await admin('POST', '/api/templates', corpo({ conteudo: '{empresa} geral {nome}' }))).corpo;
    assert.deepEqual([(await rota('cobranca_manual', plano.id)).origem, (await rota('cobranca_manual', plano.id)).conteudo], ['CONTA', '{empresa} geral {nome}']);
    const doPlano = (await admin('POST', '/api/templates', corpo({ produtoId: plano.id, conteudo: '{empresa} do plano', comImagem: true }))).corpo;
    const r = await rota('cobranca_manual', plano.id);
    assert.deepEqual([r.origem, r.conteudo, r.comImagem, r.id], ['PLANO', '{empresa} do plano', true, doPlano.id]);
    // desativado cai para o próximo da cadeia
    await admin('PUT', `/api/templates/${doPlano.id}`, { conteudo: doPlano.conteudo, comImagem: true, ativo: false, versao: doPlano.versao });
    assert.equal((await rota('cobranca_manual', plano.id)).origem, 'CONTA');
    await admin('PUT', `/api/templates/${geral.id}`, { conteudo: geral.conteudo, comImagem: false, ativo: false, versao: geral.versao });
    assert.equal((await rota('cobranca_manual', plano.id)).origem, 'PADRAO');
    assert.equal((await admin('GET', '/api/templates/resolver?finalidade=nada')).status, 400);
    assert.equal((await admin('GET', '/api/templates/resolver?finalidade=cobranca_manual&produtoId=abc')).status, 400);
    // a função da biblioteca dá o mesmo resultado e nunca devolve modelo de outra empresa
    assert.equal(resolverTemplate(s.db, donoA, 'cobranca_manual', plano.id).origem, 'PADRAO');
    assert.equal(resolverTemplate(s.db, donoA + 99, 'cobranca_manual', plano.id).origem, 'PADRAO');
    assert.equal(resolverTemplate(s.db, donoA, 'dias_futuro_3', null).conteudo.includes('{empresa}'), true);
  } finally { s.fechar(); }
});

test('banco: gatilho recusa modelo apontando para plano de outra empresa e a unicidade vale por empresa/finalidade/plano', async () => {
  const { s, planoOutro, donoA } = await cenario();
  try {
    assert.throws(() => s.db.prepare("INSERT INTO templates_mensagem (owner_id, finalidade, produto_id, conteudo) VALUES (?, 'cobranca_manual', ?, '{empresa}')").run(donoA, planoOutro.id), /fora da empresa/);
    s.db.prepare("INSERT INTO templates_mensagem (owner_id, finalidade, conteudo) VALUES (?, 'cobranca_manual', '{empresa}')").run(donoA);
    assert.throws(() => s.db.prepare("INSERT INTO templates_mensagem (owner_id, finalidade, conteudo) VALUES (?, 'cobranca_manual', '{empresa} 2')").run(donoA), /UNIQUE/);
  } finally { s.fechar(); }
});
