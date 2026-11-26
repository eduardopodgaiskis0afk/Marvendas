import test from 'node:test';
import assert from 'node:assert/strict';
import { subirAdm } from './teste-util.js';
import { subir } from '../test-utils.js';
import { FORMATOS_DATA, TAMANHO_MAXIMO_DATA, formatarData } from '../lib/formato-data.js';
import { renderizar, validarConteudo } from '../lib/templates.js';
import { criarConvite } from '../lib/ativacao.js';

// T21: textos padrão do sistema (Super ADM), formatos de data e semeadura de contas NOVAS sem sobrescrever personalizações.
const TXT = 'Olá, {nome}! A {empresa} cobra {servico}: {valor} até {data}. Pague: {link_pagamento}';

test('formatos de data: todos os presets × datas de borda, direto da string (sem fuso)', () => {
  const casos = {
    '2026-11-20': ['20/11/2026', '20-11-2026', '2026-11-20', '20/NOV/2026', '20 nov 2026', '20 de novembro de 2026'],
    '2026-12-31': ['31/12/2026', '31-12-2026', '2026-12-31', '31/DEZ/2026', '31 dez 2026', '31 de dezembro de 2026'],
    '2027-01-01': ['01/01/2027', '01-01-2027', '2027-01-01', '01/JAN/2027', '01 jan 2027', '01 de janeiro de 2027'],
    '2028-02-29': ['29/02/2028', '29-02-2028', '2028-02-29', '29/FEV/2028', '29 fev 2028', '29 de fevereiro de 2028'], // bissexto
    '2026-03-05': ['05/03/2026', '05-03-2026', '2026-03-05', '05/MAR/2026', '05 mar 2026', '05 de março de 2026'],
  };
  assert.deepEqual([...FORMATOS_DATA], ['DD/MM/AAAA', 'DD-MM-AAAA', 'AAAA-MM-DD', 'DD/MMM/AAAA', 'DD mmm AAAA', 'DD de MMMM de AAAA']);
  for (const [iso, esperado] of Object.entries(casos)) assert.deepEqual(FORMATOS_DATA.map((f) => formatarData(iso, f)), esperado, iso);
  // todos os 12 meses nos formatos com nome (conferindo cada nome)
  const abrev = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
  abrev.forEach((a, i) => assert.equal(formatarData(`2026-${String(i + 1).padStart(2, '0')}-10`, 'DD/MMM/AAAA'), `10/${a}/2026`));
  // entradas inválidas nunca viram texto estranho
  for (const ruim of ['', null, undefined, '2026-13-01', '2026-00-10', '2026-12-32', '2026-12-00', '20/11/2026', '2026-1-1', 42]) assert.equal(formatarData(ruim, 'DD/MM/AAAA'), '', String(ruim));
  assert.equal(formatarData('2026-11-20', 'formato-inexistente'), '20/11/2026', 'formato desconhecido cai no padrão');
  assert.equal(TAMANHO_MAXIMO_DATA, 23);
  // o renderizador usa o formato e a validação conta o pior caso com ele
  assert.equal(renderizar('{data} {empresa}', { data: '2026-11-20', empresa: 'A' }, { formatoData: 'DD de MMMM de AAAA' }), '20 de novembro de 2026 A');
  const v = validarConteudo('{data} {empresa}', { comImagem: false });
  assert.equal(v.piorCaso, 23 + 1 + 80);
});

async function ambiente() {
  const s = await subirAdm();
  const app = await subir(() => s.relogio.agora, { plataforma: s.plataforma, ponte: s.ponte });
  const { cliente } = await s.entrar();
  return { s, app, adm: cliente, fechar: () => { app.fechar(); s.fechar(); } };
}

test('Super ADM: lista (13 padrões do código), edita com versão, restaura, valida e audita', async () => {
  const { s, adm, fechar } = await ambiente();
  try {
    const sem = s.novoCliente();
    for (const [m, c, b] of [['GET', '/api/adm/textos-padrao'], ['PUT', '/api/adm/textos-padrao/vencimento_hoje', { conteudo: TXT, versao: 0 }], ['DELETE', '/api/adm/textos-padrao/vencimento_hoje'], ['POST', '/api/adm/textos-padrao/previa', { conteudo: TXT }]]) assert.equal((await sem(m, c, b)).status, 401, `${m} ${c}`);
    assert.equal((await adm('PUT', '/api/adm/textos-padrao/vencimento_hoje', { conteudo: TXT, versao: 0 }, { Origin: 'https://evil.com' })).status, 403);
    const l = (await adm('GET', '/api/adm/textos-padrao')).corpo;
    assert.equal(l.templates.length, 13);
    assert.ok(l.templates.every((t) => t.personalizado === false && t.versao === 0 && t.conteudo.includes('{empresa}')));
    assert.deepEqual(l.formatosData, [...FORMATOS_DATA]);
    assert.ok(l.variaveis.includes('link_pagamento'));
    // cria (versão 0 = ainda não personalizado), depois edita com a versão 1
    const a = await adm('PUT', '/api/adm/textos-padrao/vencimento_hoje', { conteudo: TXT, versao: 0 });
    assert.equal(a.status, 200, JSON.stringify(a.corpo));
    assert.deepEqual([a.corpo.personalizado, a.corpo.versao, a.corpo.conteudo], [true, 1, TXT]);
    const b = await adm('PUT', '/api/adm/textos-padrao/vencimento_hoje', { conteudo: TXT + ' Obrigado!', versao: 1 });
    assert.equal(b.corpo.versao, 2);
    assert.equal((await adm('PUT', '/api/adm/textos-padrao/vencimento_hoje', { conteudo: TXT, versao: 1 })).status, 409, 'versão velha');
    assert.equal((await adm('PUT', '/api/adm/textos-padrao/dias_futuro_7', { conteudo: TXT, versao: 3 })).status, 409, 'versão 3 em texto nunca editado');
    // validações (as mesmas dos textos das empresas)
    for (const [conteudo, re] of [['', /vazio/i], ['sem empresa {nome}', /empresa/], ['{empresa} {invasor}', /desconhecida/i], ['{empresa} <b>x</b>', /HTML/i], ['{empresa} {', /chave/i], ['{empresa} ' + 'x'.repeat(4100), /passa de/], ['{empresa}\u0007', /controle/]]) {
      const r = await adm('PUT', '/api/adm/textos-padrao/dias_futuro_7', { conteudo, versao: 0 });
      assert.equal(r.status, 400, conteudo.slice(0, 30));
      assert.match(r.corpo.erro, re);
    }
    assert.equal((await adm('PUT', '/api/adm/textos-padrao/dias_futuro_7', { conteudo: TXT })).status, 400, 'sem versão');
    assert.equal((await adm('PUT', '/api/adm/textos-padrao/inexistente', { conteudo: TXT, versao: 0 })).status, 404);
    assert.equal((await adm('PUT', '/api/adm/textos-padrao/dias_futuro_99', { conteudo: TXT, versao: 0 })).status, 404);
    // prévia com o exemplo Carlos / academia
    const p = await adm('POST', '/api/adm/textos-padrao/previa', { conteudo: TXT, formatoData: 'DD de MMMM de AAAA' });
    assert.equal(p.corpo.texto, 'Olá, Carlos! A Academia Forma cobra Musculação: R$ 120,00 até 20 de novembro de 2026. Pague: https://exemplo.com.br/p/abc123');
    assert.equal((await adm('POST', '/api/adm/textos-padrao/previa', { conteudo: TXT, formatoData: 'XX' })).status, 400);
    assert.equal((await adm('POST', '/api/adm/textos-padrao/previa', { conteudo: '{x}' })).status, 400);
    // restaurar volta ao padrão do código
    const r = await adm('DELETE', '/api/adm/textos-padrao/vencimento_hoje');
    assert.deepEqual([r.corpo.personalizado, r.corpo.versao], [false, 0]);
    assert.ok(r.corpo.conteudo.includes('Hoje vence'));
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM templates_sistema').get().n, 0);
    assert.equal((await adm('DELETE', '/api/adm/textos-padrao/dias_futuro_7')).status, 200, 'restaurar o que nunca foi editado não faz nada');
    const aud = s.plataforma.prepare("SELECT ator, acao, conta_id FROM audit_log WHERE acao LIKE 'template_sistema%' ORDER BY id").all().map((x) => ({ ...x }));
    assert.deepEqual(aud.map((x) => x.acao), ['template_sistema_alterado', 'template_sistema_alterado', 'template_sistema_restaurado']);
    assert.ok(aud.every((x) => x.ator === 'super_adm' && x.conta_id === null));
  } finally { fechar(); }
});

test('semeadura: conta NOVA (cadastro ou convite) recebe cópia; contas existentes e personalizações ficam intactas', async () => {
  const { s, app, adm, fechar } = await ambiente();
  try {
    const antiga = await app.novoUsuario('antiga@loja.com'); // criada ANTES de existir texto do sistema
    const idAntiga = s.plataforma.prepare('SELECT id FROM contas ORDER BY id DESC LIMIT 1').get().id;
    await adm('PUT', '/api/adm/textos-padrao/vencimento_hoje', { conteudo: TXT, versao: 0 });
    await adm('PUT', '/api/adm/textos-padrao/dias_futuro_3', { conteudo: '{empresa} em 3 dias: {data}', versao: 0 });
    const meus = (id) => app.db.prepare('SELECT finalidade, conteudo, produto_id, com_imagem, ativo FROM templates_mensagem WHERE owner_id = ? ORDER BY finalidade').all(id).map((x) => ({ ...x }));
    assert.deepEqual(meus(idAntiga), [], 'conta antiga não é tocada');
    // cadastro novo
    await app.novoUsuario('nova@loja.com');
    const idNova = app.db.prepare("SELECT id FROM usuarios WHERE email = 'nova@loja.com'").get().id;
    assert.deepEqual(meus(idNova), [
      { finalidade: 'dias_futuro_3', conteudo: '{empresa} em 3 dias: {data}', produto_id: null, com_imagem: 0, ativo: 1 },
      { finalidade: 'vencimento_hoje', conteudo: TXT, produto_id: null, com_imagem: 0, ativo: 1 },
    ]);
    // o Super ADM muda de novo: a conta que já recebeu a cópia NÃO muda (e nem a antiga)
    await adm('PUT', '/api/adm/textos-padrao/vencimento_hoje', { conteudo: TXT + ' Novo!', versao: 1 });
    assert.equal(meus(idNova).find((x) => x.finalidade === 'vencimento_hoje').conteudo, TXT);
    assert.deepEqual(meus(idAntiga), []);
    // conta nova por convite
    const c = criarConvite(s.plataforma, { chave: 'conv-t21-0001', nome: 'Via Convite', email: 'convite@loja.com', plano: {}, motivo: 'teste', agora: s.relogio.agora });
    const ac = await fetch(`${app.base}/api/convite/aceitar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: c.token, senha: 'senha-forte-123' }) });
    assert.equal(ac.status, 201);
    const idConvite = app.db.prepare("SELECT id FROM usuarios WHERE email = 'convite@loja.com'").get().id;
    assert.deepEqual(meus(idConvite).map((x) => [x.finalidade, x.conteudo]), [['dias_futuro_3', '{empresa} em 3 dias: {data}'], ['vencimento_hoje', TXT + ' Novo!']]);
    // semear de novo nunca sobrescreve o que a empresa personalizou
    const { semearTemplates } = await import('../lib/semear-templates.js');
    app.db.prepare("UPDATE templates_mensagem SET conteudo = '{empresa} meu texto' WHERE owner_id = ? AND finalidade = 'vencimento_hoje'").run(idConvite);
    assert.equal(semearTemplates(app.db, s.plataforma, idConvite), 0);
    assert.equal(meus(idConvite).find((x) => x.finalidade === 'vencimento_hoje').conteudo, '{empresa} meu texto');
    void antiga;
  } finally { fechar(); }
});

test('formato de data da empresa: novos presets são aceitos na configuração e usados nas mensagens (banco recriado mantém os dados)', async () => {
  const { app, fechar } = await ambiente();
  try {
    const u = await app.novoUsuario('fmt@loja.com');
    assert.deepEqual((await u('GET', '/api/config')).corpo.opcoes.formatosData, [...FORMATOS_DATA]);
    for (const f of FORMATOS_DATA) assert.equal((await u('PUT', '/api/config', { formatoData: f })).corpo.formatoData, f);
    assert.equal((await u('PUT', '/api/config', { formatoData: 'DD.MM.AAAA' })).status, 400);
    assert.throws(() => app.db.prepare("UPDATE config_conta SET formato_data = 'XX'").run(), /CHECK|constraint/i, 'o banco também recusa');
    await u('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', formatoData: 'DD de MMMM de AAAA' });
    const pr = await u('POST', '/api/templates/previa', { conteudo: '{empresa}: {data}', comImagem: false });
    assert.match(pr.corpo.texto, /Academia|Sua Empresa/);
    assert.match(pr.corpo.texto, /\d{2} de \w+ de 2026/);
  } finally { fechar(); }
});

test('duas pessoas criando o MESMO texto ao mesmo tempo: a segunda recebe 409 (nunca 500)', async () => {
  const { s, fechar } = await ambiente();
  try {
    const { salvarTemplateSistema } = await import('../lib/templates-sistema.js');
    // a segunda gravação "chega" quando a linha já existe, mas com a versão 0 que ela lia antes
    s.plataforma.prepare("INSERT INTO templates_sistema (finalidade, conteudo, versao, atualizado_em) VALUES ('vencimento_hoje', '{empresa} a', 1, 'x')").run();
    assert.throws(() => salvarTemplateSistema(s.plataforma, { finalidade: 'vencimento_hoje', conteudo: TXT, versao: 0 }), (e) => e.status === 409);
  } finally { fechar(); }
});
