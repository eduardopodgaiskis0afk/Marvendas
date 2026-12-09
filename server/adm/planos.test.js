import test from 'node:test';
import assert from 'node:assert/strict';
import { subirAdm } from './teste-util.js';
import { subir } from '../test-utils.js';

// T15: planos do SISTEMA (o que o Super ADM vende) e vitrine pública. Só ativos marcados para a vitrine aparecem; plano inativo
// some; nada de comprador, cliente final ou flag interna na resposta pública; edição com versão (sem sobrescrever outra aba).
const PRO = { nome: 'Profissional', descricao: 'Para quem vende todo mês', precoCentavos: 9900, duracaoQtd: 1, duracaoUnidade: 'MESES', limiteClientes: 100, funcionalidades: ['Cobrança por WhatsApp', 'Vencimentos por cliente'], ordem: 2 };
const BASICO = { nome: 'Básico', precoCentavos: 4900, duracaoQtd: 30, duracaoUnidade: 'DIAS', limiteClientes: 20, ordem: 1 };

async function ambiente() {
  const s = await subirAdm();
  const app = await subir(() => s.relogio.agora, { plataforma: s.plataforma, ponte: s.ponte });
  const { cliente } = await s.entrar();
  const publico = await app.entrar('ninguem@x.com', 'nada-nada-1'); // cliente sem sessão válida: só rotas públicas
  return { s, app, adm: cliente, publico, fechar: () => { app.fechar(); s.fechar(); } };
}

test('Super ADM: exige sessão; cria, lista e edita planos (parcial, com versão); nada é apagado', async () => {
  const { s, adm, fechar } = await ambiente();
  try {
    const sem = s.novoCliente();
    for (const [m, c, b] of [['GET', '/api/adm/planos'], ['POST', '/api/adm/planos', PRO], ['PUT', '/api/adm/planos/1', { nome: 'X', versao: 1 }]]) assert.equal((await sem(m, c, b)).status, 401, `${m} ${c}`);
    assert.equal((await adm('POST', '/api/adm/planos', PRO, { Origin: 'https://evil.com' })).status, 403, 'origem estranha');
    const c1 = await adm('POST', '/api/adm/planos', PRO);
    assert.equal(c1.status, 201, JSON.stringify(c1.corpo));
    assert.deepEqual([c1.corpo.nome, c1.corpo.precoCentavos, c1.corpo.duracaoDias, c1.corpo.limiteClientes, c1.corpo.ativo, c1.corpo.vitrine, c1.corpo.versao], ['Profissional', 9900, 30, 100, true, true, 1]);
    assert.deepEqual(c1.corpo.funcionalidades, ['Cobrança por WhatsApp', 'Vencimentos por cliente']);
    const c2 = (await adm('POST', '/api/adm/planos', BASICO)).corpo;
    assert.equal(c2.duracaoDias, 30);
    assert.equal((await adm('POST', '/api/adm/planos', { ...BASICO, nome: ' básico ' })).status, 409, 'nome repetido (sem diferenciar caixa)');
    const lista = (await adm('GET', '/api/adm/planos')).corpo.planos;
    assert.deepEqual(lista.map((p) => p.nome), ['Básico', 'Profissional'], 'ordenados por ordem');
    // edição parcial com versão
    const ed = await adm('PUT', `/api/adm/planos/${c1.corpo.id}`, { versao: 1, precoCentavos: 12900, funcionalidades: ['Tudo do Básico'] });
    assert.equal(ed.status, 200);
    assert.deepEqual([ed.corpo.precoCentavos, ed.corpo.versao, ed.corpo.nome, ed.corpo.limiteClientes, ed.corpo.funcionalidades], [12900, 2, 'Profissional', 100, ['Tudo do Básico']]);
    // versão velha: 409 com o estado atual
    const velha = await adm('PUT', `/api/adm/planos/${c1.corpo.id}`, { versao: 1, nome: 'Outra aba' });
    assert.equal(velha.status, 409);
    assert.equal(velha.corpo.plano.versao, 2);
    assert.equal((await adm('PUT', `/api/adm/planos/${c1.corpo.id}`, { nome: 'Sem versão' })).status, 400);
    assert.equal((await adm('PUT', `/api/adm/planos/${c1.corpo.id}`, { versao: 2 })).status, 400, 'nada para alterar');
    assert.equal((await adm('PUT', '/api/adm/planos/999', { versao: 1, nome: 'Não existe' })).status, 404);
    assert.equal((await adm('PUT', '/api/adm/planos/abc', { versao: 1, nome: 'Inválido' })).status, 404);
    assert.equal((await adm('PUT', `/api/adm/planos/${c2.id}`, { versao: 1, nome: 'Profissional' })).status, 409, 'renomear para um nome já usado');
    // limpar limite e descrição (null)
    const lim = await adm('PUT', `/api/adm/planos/${c1.corpo.id}`, { versao: 2, limiteClientes: null, descricao: null });
    assert.deepEqual([lim.corpo.limiteClientes, lim.corpo.descricao], [null, null]);
    // auditoria (sem dados de comprador)
    const a = s.plataforma.prepare("SELECT ator, acao, conta_id FROM audit_log WHERE acao LIKE 'plano_%' ORDER BY id").all().map((x) => ({ ...x }));
    assert.deepEqual(a.map((x) => x.acao), ['plano_criado', 'plano_criado', 'plano_alterado', 'plano_alterado']);
    assert.ok(a.every((x) => x.ator === 'super_adm' && x.conta_id === null));
  } finally { fechar(); }
});

test('Super ADM: valida cada campo e não grava nada em caso de erro', async () => {
  const { s, adm, fechar } = await ambiente();
  try {
    for (const [corpo, msg] of [
      [{ ...PRO, nome: '' }, /nome/i], [{ ...PRO, nome: 'x' }, /nome/i], [{ ...PRO, nome: 'x'.repeat(61) }, /nome/i], [{ ...PRO, nome: 'a\u0007b' }, /nome/i],
      [{ ...PRO, descricao: 'x'.repeat(201) }, /descri/i], [{ ...PRO, precoCentavos: -1 }, /preço/i], [{ ...PRO, precoCentavos: 1.5 }, /preço/i], [{ ...PRO, precoCentavos: '99' }, /preço/i],
      [{ ...PRO, duracaoQtd: 0 }, /dura/i], [{ ...PRO, duracaoUnidade: 'ANOS' }, /unidade/i], [{ ...PRO, duracaoQtd: 121, duracaoUnidade: 'MESES' }, /dura|CHECK|constraint/i],
      [{ ...PRO, limiteClientes: -5 }, /limite/i], [{ ...PRO, limiteClientes: '10' }, /limite/i],
      [{ ...PRO, funcionalidades: 'texto' }, /funcionalidades/i], [{ ...PRO, funcionalidades: Array(9).fill('x') }, /funcionalidades/i], [{ ...PRO, funcionalidades: ['x'.repeat(81)] }, /funcionalidades/i], [{ ...PRO, funcionalidades: [''] }, /funcionalidades/i],
      [{ ...PRO, ativo: 'sim' }, /ativo/i], [{ ...PRO, vitrine: 1 }, /vitrine/i], [{ ...PRO, ordem: 1000 }, /ordem/i], [{ ...PRO, ordem: -1 }, /ordem/i],
      [{ ...PRO, id: 5 }, /não aceito/i], [{ ...PRO, versao: 3 }, null], [{ nome: 'Só nome' }, /preço/i], [[], /dados/i],
    ]) {
      if (msg === null) continue;
      const r = await adm('POST', '/api/adm/planos', corpo);
      assert.equal(r.status, 400, JSON.stringify(corpo).slice(0, 80));
      assert.match(r.corpo.erro, msg, JSON.stringify(corpo).slice(0, 80));
    }
    assert.equal(s.plataforma.prepare('SELECT count(*) n FROM planos_sistema').get().n, 0);
    // o banco também recusa por SQL direto
    assert.throws(() => s.plataforma.prepare("INSERT INTO planos_sistema (nome, preco_centavos, duracao_qtd, duracao_unidade, criado_em, atualizado_em) VALUES ('X1', -1, 1, 'DIAS', 'a', 'a')").run(), /CHECK|constraint/i);
    assert.throws(() => s.plataforma.prepare("INSERT INTO planos_sistema (nome, preco_centavos, duracao_qtd, duracao_unidade, funcionalidades, criado_em, atualizado_em) VALUES ('X2', 1, 1, 'DIAS', '{\"a\":1}', 'a', 'a')").run(), /CHECK|constraint/i);
    assert.throws(() => s.plataforma.prepare("INSERT INTO planos_sistema (nome, preco_centavos, duracao_qtd, duracao_unidade, criado_em, atualizado_em) VALUES ('X3', 1, 200, 'MESES', 'a', 'a')").run(), /CHECK|constraint/i);
  } finally { fechar(); }
});

test('vitrine pública: sem login; só planos ATIVOS marcados para a vitrine; plano inativo ou fora da vitrine some; campos fechados', async () => {
  const { s, adm, publico, fechar } = await ambiente();
  try {
    assert.deepEqual((await publico('GET', '/api/vitrine')).corpo.planos, [], 'vazia no começo');
    const pro = (await adm('POST', '/api/adm/planos', PRO)).corpo;
    const basico = (await adm('POST', '/api/adm/planos', BASICO)).corpo;
    const oculto = (await adm('POST', '/api/adm/planos', { nome: 'Sob consulta', precoCentavos: 0, duracaoQtd: 1, duracaoUnidade: 'MESES', vitrine: false })).corpo;
    const rascunho = (await adm('POST', '/api/adm/planos', { nome: 'Rascunho', precoCentavos: 100, duracaoQtd: 1, duracaoUnidade: 'MESES', ativo: false })).corpo;
    const v = await publico('GET', '/api/vitrine');
    assert.equal(v.status, 200);
    assert.deepEqual(v.corpo.planos.map((p) => p.nome), ['Básico', 'Profissional'], 'só ativos da vitrine, na ordem');
    for (const p of v.corpo.planos) assert.deepEqual(Object.keys(p).sort(), ['descricao', 'duracaoDias', 'duracaoQtd', 'duracaoUnidade', 'funcionalidades', 'id', 'limiteClientes', 'mensagemAdicional', 'nome', 'precoCentavos', 'rotuloCobranca', 'textoBotao']);
    assert.equal(v.corpo.comoFunciona.length, 5);
    assert.ok(v.corpo.comoFunciona.every((p) => p.titulo && p.texto));
    assert.ok(v.corpo.funcionalidades.length >= 3);
    assert.equal(v.cabecalhos['cache-control'], 'no-cache');
    // plano inativo some; reativar volta; tirar da vitrine some
    await adm('PUT', `/api/adm/planos/${pro.id}`, { versao: 1, ativo: false });
    assert.deepEqual((await publico('GET', '/api/vitrine')).corpo.planos.map((p) => p.nome), ['Básico']);
    await adm('PUT', `/api/adm/planos/${pro.id}`, { versao: 2, ativo: true });
    await adm('PUT', `/api/adm/planos/${basico.id}`, { versao: 1, vitrine: false });
    assert.deepEqual((await publico('GET', '/api/vitrine')).corpo.planos.map((p) => p.nome), ['Profissional']);
    await adm('PUT', `/api/adm/planos/${rascunho.id}`, { versao: 1, ativo: true });
    await adm('PUT', `/api/adm/planos/${oculto.id}`, { versao: 1, vitrine: true });
    assert.deepEqual((await publico('GET', '/api/vitrine')).corpo.planos.map((p) => p.nome), ['Sob consulta', 'Rascunho', 'Profissional'], 'ordem 0 (por id) e depois ordem 2');
    // ordem por "ordem" e depois por id
    await adm('PUT', `/api/adm/planos/${oculto.id}`, { versao: 2, ordem: 5 });
    assert.equal((await publico('GET', '/api/vitrine')).corpo.planos.at(-1).nome, 'Sob consulta');
    // nada interno na resposta pública: só as chaves de venda
    const corpoPublico = (await publico('GET', '/api/vitrine')).corpo;
    assert.deepEqual(Object.keys(corpoPublico).sort(), ['comoFunciona', 'funcionalidades', 'planos']);
    assert.ok(!/"(versao|ativo|vitrine|ordem|conta|email|token|contaId|contato)"/.test(JSON.stringify(corpoPublico)));
    void s;
  } finally { fechar(); }
});

// Aba "Planos do sistema" controla a vitrine inteira: textos do cartão, no máximo 4 planos e exclusão (lógica, com confirmação na tela).
const CARTAO = { nome: 'Plus', descricao: 'Ideal para quem cresce', precoCentavos: 3999, duracaoQtd: 1, duracaoUnidade: 'MESES', rotuloCobranca: '/mês', textoBotao: 'Assine o Plus', mensagemAdicional: 'Já tem um plano? Fale com o suporte.', funcionalidades: ['Conversas ilimitadas', 'Mais mensagens'] };

test('vitrine mostra exatamente o que a Super Admin cadastrou: nome, preço, rótulo, botão, descrições e mensagem opcional', async () => {
  const { adm, publico, fechar } = await ambiente();
  try {
    const c = (await adm('POST', '/api/adm/planos', CARTAO)).corpo;
    assert.deepEqual([c.rotuloCobranca, c.textoBotao, c.mensagemAdicional], ['/mês', 'Assine o Plus', 'Já tem um plano? Fale com o suporte.']);
    let v = (await publico('GET', '/api/vitrine')).corpo.planos[0];
    assert.deepEqual([v.nome, v.descricao, v.precoCentavos, v.rotuloCobranca, v.textoBotao, v.mensagemAdicional, v.funcionalidades], ['Plus', 'Ideal para quem cresce', 3999, '/mês', 'Assine o Plus', 'Já tem um plano? Fale com o suporte.', ['Conversas ilimitadas', 'Mais mensagens']]);
    // edição: nome, preço, descrições (tirar uma, pôr outra, mudar a ordem) e apagar a mensagem opcional
    const ed = await adm('PUT', `/api/adm/planos/${c.id}`, { versao: c.versao, nome: 'Plus 2', precoCentavos: 4999, funcionalidades: ['Suporte prioritário', 'Conversas ilimitadas'], mensagemAdicional: '' });
    assert.equal(ed.status, 200);
    v = (await publico('GET', '/api/vitrine')).corpo.planos[0];
    assert.deepEqual([v.nome, v.precoCentavos, v.funcionalidades, v.mensagemAdicional], ['Plus 2', 4999, ['Suporte prioritário', 'Conversas ilimitadas'], null]);
    // validação dos textos novos
    for (const [k, n] of [['rotuloCobranca', 21], ['textoBotao', 41], ['mensagemAdicional', 201]]) assert.equal((await adm('POST', '/api/adm/planos', { ...CARTAO, nome: `X${k}`, [k]: 'x'.repeat(n) })).status, 400, k);
  } finally { fechar(); }
});

test('no máximo 4 planos; excluir libera vaga, some da vitrine e do checkout, e o nome pode ser reusado', async () => {
  const { s, app, adm, publico, fechar } = await ambiente();
  try {
    const criados = [];
    for (const nome of ['Free', 'Go', 'Plus', 'Pro']) criados.push((await adm('POST', '/api/adm/planos', { ...CARTAO, nome })).corpo);
    const quinto = await adm('POST', '/api/adm/planos', { ...CARTAO, nome: 'Max' });
    assert.equal(quinto.status, 409);
    assert.match(quinto.corpo.erro, /limite.*4/i);
    assert.equal((await adm('GET', '/api/adm/planos')).corpo.maximo, 4);
    const go = criados[1];
    // exclusão exige a versão e não aceita sessão alheia
    assert.equal((await s.novoCliente()('DELETE', `/api/adm/planos/${go.id}`, { versao: go.versao })).status, 401);
    assert.equal((await adm('DELETE', `/api/adm/planos/${go.id}`, {})).status, 400);
    assert.equal((await adm('DELETE', `/api/adm/planos/${go.id}`, { versao: 99 })).status, 409);
    assert.equal((await adm('DELETE', `/api/adm/planos/${go.id}`, { versao: go.versao })).status, 204);
    assert.equal((await adm('DELETE', `/api/adm/planos/${go.id}`, { versao: go.versao })).status, 404, 'excluir de novo');
    assert.deepEqual((await adm('GET', '/api/adm/planos')).corpo.planos.map((p) => p.nome).sort(), ['Free', 'Plus', 'Pro']);
    assert.ok(!(await publico('GET', '/api/vitrine')).corpo.planos.some((p) => p.nome === 'Go'));
    assert.equal((await adm('PUT', `/api/adm/planos/${go.id}`, { versao: go.versao + 1, nome: 'Volta' })).status, 404, 'plano excluído não se edita');
    const compra = await (await app.entrar('x@x.com', 'nada-nada-1'))('POST', '/api/checkout', { planoId: go.id, nome: 'Rita Dias', email: 'rita@loja.com', whatsapp: '11912345678' });
    assert.notEqual(compra.status, 201, 'checkout recusa plano excluído');
    // a vaga voltou e o nome está livre
    assert.equal((await adm('POST', '/api/adm/planos', { ...CARTAO, nome: 'Go' })).status, 201);
    assert.equal((await adm('POST', '/api/adm/planos', { ...CARTAO, nome: 'Max' })).status, 409, 'de novo no limite');
    // o histórico continua no banco, e o banco recusa reativar o excluído
    assert.ok(s.plataforma.prepare('SELECT excluido_em FROM planos_sistema WHERE id = ?').get(go.id).excluido_em);
    assert.throws(() => s.plataforma.prepare('UPDATE planos_sistema SET ativo = 1 WHERE id = ?').run(go.id), /excluido/);
    const aud = s.plataforma.prepare("SELECT acao FROM audit_log WHERE acao = 'plano_excluido'").all();
    assert.equal(aud.length, 1);
  } finally { fechar(); }
});
