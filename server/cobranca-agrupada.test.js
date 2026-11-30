import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { gerarCobrancasDevidas } from './services/cobranca-ciclo.js';

// Clientes com VÁRIOS serviços: cobrança individual e agrupada (total calculado no servidor), vinculação a cliente existente,
// renovação individual/antecipada sem duplicar. O que o usuário vê é sempre o que o servidor calculou dos dados reais.
const clock = { agora: new Date('2026-12-01T15:00:00Z') }; // 12:00 em São Paulo, 01/12/2026
const relogio = () => clock.agora;
// Aplicativo: R$ 25,00, vence todo dia 10 (próximo: 10/12). Hospedagem: R$ 100,00, vence todo dia 15.
const APP = { nomeServico: 'Aplicativo', valorCentavos: 2500, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10, validadeDias: 30 };
const HOSP = { nomeServico: 'Hospedagem', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-15', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 15, validadeDias: 30 };

async function cenario() {
  clock.agora = new Date('2026-12-01T15:00:00Z');
  const db = abrirBanco(':memory:');
  const provedores = { MOCK: criarMockProvider({ db, relogio }) };
  const s = await subir(relogio, { db, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const outro = await s.novoUsuario('bia@b.com');
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
  const painel = await novoProduto(admin, { nome: 'Painel', valorCentavos: 6000, diasValidade: 30 });
  const marcelino = await criarCliente(admin, painel, { nome: 'Marcelino', contato: '(11) 91234-5678' });
  const app = (await admin('POST', `/api/clientes/${marcelino.id}/contratacoes`, APP)).corpo;
  const hosp = (await admin('POST', `/api/clientes/${marcelino.id}/contratacoes`, HOSP)).corpo;
  const servicos = (await admin('GET', `/api/clientes/${marcelino.id}/contratacoes`)).corpo;
  const espelho = servicos.find((k) => k.origem === 'CLIENTE_LEGADO');
  return { s, db, admin, outro, painel, marcelino, app, hosp, espelho };
}
const previa = (u, id, ids) => u('POST', `/api/clientes/${id}/cobranca-agrupada/previa`, { contratacaoIds: ids });
const criar = (u, id, ids, operacao = 'op-0000001') => u('POST', `/api/clientes/${id}/cobranca-agrupada`, { contratacaoIds: ids, operacao });

test('um cliente tem vários serviços, cada um com valor, vencimento e situação próprios; a lista conta os serviços reais', async () => {
  const { s, admin, marcelino, app, hosp, espelho } = await cenario();
  try {
    const lista = (await admin('GET', `/api/clientes/${marcelino.id}/contratacoes`)).corpo;
    assert.equal(lista.length, 3);
    const por = Object.fromEntries(lista.map((k) => [k.nomeServico, k]));
    assert.deepEqual([por.Painel.valorCentavos, por.Aplicativo.valorCentavos, por.Hospedagem.valorCentavos], [6000, 2500, 10000]);
    assert.deepEqual([por.Aplicativo.proximoVencimento, por.Hospedagem.proximoVencimento], ['2026-12-10', '2026-12-15']);
    assert.equal(por.Painel.proximoVencimento, '2026-12-31');
    assert.ok(lista.every((k) => k.status === 'ATIVA'));
    assert.equal(new Set([espelho.id, app.id, hosp.id]).size, 3);
    // a listagem de clientes: UM cadastro, com a contagem real de serviços
    const clientes = (await admin('GET', '/api/clientes')).corpo;
    assert.equal(clientes.length, 1);
    assert.equal(clientes[0].servicosAtivos, 3);
    assert.equal(clientes[0].vencimentoServicos, '2026-12-10', 'o próximo vencimento do cliente é o do serviço que vence primeiro');
  } finally { s.fechar(); }
});

test('prévia: o TOTAL é a soma dos valores reais do banco; valores enviados no corpo são ignorados', async () => {
  const { s, admin, marcelino, app, espelho } = await cenario();
  try {
    const r = await admin('POST', `/api/clientes/${marcelino.id}/cobranca-agrupada/previa`, { contratacaoIds: [espelho.id, app.id], totalCentavos: 1, valorCentavos: 1, itens: [{ valorCentavos: 1 }] });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.totalCentavos, 8500);
    assert.deepEqual(r.corpo.itens.map((i) => [i.nomeServico, i.valorCentavos, i.vencimento]), [['Painel', 6000, '2026-12-31'], ['Aplicativo', 2500, '2026-12-10']]);
    assert.equal(r.corpo.vencimento, '2026-12-10', 'regra do vencimento do grupo: o mais próximo entre os incluídos');
    assert.match(r.corpo.texto, /Painel: R\$ 60,00 \(vence em 31\/12\/2026\)/);
    assert.match(r.corpo.texto, /Aplicativo: R\$ 25,00 \(vence em 10\/12\/2026\)/);
    assert.match(r.corpo.texto, /Total da cobrança: R\$ 85,00\./);
    assert.match(r.corpo.texto, /Marcelino/);
    assert.doesNotMatch(r.corpo.texto, /Hospedagem/, 'só os serviços selecionados');
    // a prévia não grava nada
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM cobrancas_agrupadas').get().n, 0);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM cobrancas').get().n, 0);
    // seleção diferente → total diferente, sem misturar
    assert.equal((await previa(admin, marcelino.id, [app.id])).corpo.totalCentavos, 2500);
  } finally { s.fechar(); }
});

test('criar: um grupo com os itens, valores e vencimentos reais; os vencimentos individuais NÃO mudam', async () => {
  const { s, db, admin, marcelino, app, espelho } = await cenario();
  try {
    const antes = db.prepare('SELECT id, proximo_vencimento, valor_centavos, versao FROM contratacoes ORDER BY id').all().map((k) => ({ ...k }));
    const r = await criar(admin, marcelino.id, [espelho.id, app.id]);
    assert.equal(r.status, 201);
    const g = r.corpo.grupo;
    assert.equal(g.totalCentavos, 8500);
    assert.equal(g.estado, 'PENDENTE');
    assert.equal(g.vencimento, '2026-12-10');
    assert.equal(g.linkPagamento, null, 'link único depende da integração bancária: nada é inventado');
    assert.deepEqual(g.itens.map((i) => [i.nomeServico, i.valorCentavos, i.vencimento, i.estado]), [['Painel', 6000, '2026-12-31', 'PENDENTE'], ['Aplicativo', 2500, '2026-12-10', 'PENDENTE']]);
    // cada serviço tem a SUA cobrança (uma por serviço), nada duplicado
    const cob = db.prepare('SELECT contratacao_id, valor_centavos, vencimento_ref, estado FROM cobrancas ORDER BY contratacao_id').all();
    assert.equal(cob.length, 2);
    assert.deepEqual(cob.map((c) => [c.valor_centavos, c.vencimento_ref, c.estado]), [[6000, '2026-12-31', 'PENDENTE'], [2500, '2026-12-10', 'PENDENTE']]);
    // vencimentos, valores e versões dos serviços: intactos
    const depois = db.prepare('SELECT id, proximo_vencimento, valor_centavos, versao FROM contratacoes ORDER BY id').all().map((k) => ({ ...k }));
    assert.deepEqual(depois, antes);
    // o histórico de CADA serviço aponta para o grupo (sem misturar os serviços)
    const h = db.prepare("SELECT contratacao_id, depois FROM contratacao_historico WHERE campo = 'cobranca_agrupada' ORDER BY contratacao_id").all();
    assert.deepEqual(h.map((x) => [x.contratacao_id, x.depois]), [[espelho.id, String(g.id)], [app.id, String(g.id)]]);
    // consulta do grupo
    const lista = (await admin('GET', `/api/clientes/${marcelino.id}/cobrancas-agrupadas`)).corpo.grupos;
    assert.equal(lista.length, 1);
    assert.equal(lista[0].totalCentavos, 8500);
  } finally { s.fechar(); }
});

test('idempotência: o mesmo pedido repetido devolve o MESMO grupo; outro pedido com os mesmos serviços é recusado', async () => {
  const { s, db, admin, marcelino, app, espelho } = await cenario();
  try {
    const um = await criar(admin, marcelino.id, [espelho.id, app.id], 'op-duplo-clique');
    const dois = await criar(admin, marcelino.id, [app.id, espelho.id], 'op-duplo-clique');
    assert.equal(um.status, 201);
    assert.equal(dois.status, 200);
    assert.equal(dois.corpo.repetida, true);
    assert.equal(dois.corpo.grupo.id, um.corpo.grupo.id);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas_agrupadas').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas').get().n, 2);
    // mesma operação com OUTROS serviços: conflito, nada novo
    const hosp = (await admin('GET', `/api/clientes/${marcelino.id}/contratacoes`)).corpo.find((k) => k.nomeServico === 'Hospedagem');
    assert.equal((await criar(admin, marcelino.id, [hosp.id], 'op-duplo-clique')).status, 409);
    // OUTRA operação com serviço que já está em grupo aberto: não duplica a cobrança
    const outra = await criar(admin, marcelino.id, [app.id], 'op-nova-0001');
    assert.equal(outra.status, 409);
    assert.equal(outra.corpo.codigo, 'JA_AGRUPADA');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas_agrupadas').get().n, 1);
    // dois pedidos simultâneos com a mesma operação: um grupo só
    const [a, b] = await Promise.all([criar(admin, marcelino.id, [hosp.id], 'op-paralela-1'), criar(admin, marcelino.id, [hosp.id], 'op-paralela-1')]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas_agrupadas').get().n, 2);
  } finally { s.fechar(); }
});

test('elegibilidade: serviço suspenso/cancelado ou com ciclo pago não entra; a prévia explica o motivo', async () => {
  const { s, db, admin, marcelino, app, hosp, espelho } = await cenario();
  try {
    const k = (await admin('GET', `/api/contratacoes/${hosp.id}`)).corpo;
    assert.equal((await admin('POST', `/api/contratacoes/${hosp.id}/suspender`, { versao: k.versao })).status, 200);
    const p = (await previa(admin, marcelino.id, [espelho.id, hosp.id])).corpo;
    assert.equal(p.pronto, false);
    assert.equal(p.inelegiveis[0].motivo, 'NAO_ATIVO');
    assert.equal(p.totalCentavos, 6000, 'o suspenso não soma');
    const r = await criar(admin, marcelino.id, [espelho.id, hosp.id]);
    assert.equal(r.status, 409);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas_agrupadas').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas').get().n, 0, 'recusar não deixa cobrança pela metade');
    // lista de serviços para a seleção: tudo do cliente, com a situação de cada um
    const lista = (await admin('GET', `/api/clientes/${marcelino.id}/cobranca-agrupada/servicos`)).corpo.servicos;
    assert.equal(lista.length, 3);
    assert.equal(lista.find((x) => x.contratacaoId === hosp.id).elegivel, false);
    assert.equal(lista.find((x) => x.contratacaoId === app.id).elegivel, true);
    // validações de entrada
    for (const ids of [[], 'x', [0], [app.id, app.id], [1.5], Array.from({ length: 21 }, (_, i) => i + 1)]) assert.equal((await previa(admin, marcelino.id, ids)).status, 400, JSON.stringify(ids));
    assert.equal((await admin('POST', `/api/clientes/${marcelino.id}/cobranca-agrupada`, { contratacaoIds: [app.id], operacao: 'curto' })).status, 400);
  } finally { s.fechar(); }
});

test('estado do grupo nasce das cobranças: parcial quando um serviço é pago, paga quando todos; serviço pago sai da seleção do ciclo', async () => {
  const { s, admin, marcelino, app, espelho } = await cenario();
  try {
    const g = (await criar(admin, marcelino.id, [espelho.id, app.id])).corpo.grupo;
    const k = (await admin('GET', `/api/contratacoes/${app.id}`)).corpo;
    assert.equal((await admin('POST', `/api/contratacoes/${app.id}/pagamento`, { versao: k.versao })).status, 200);
    let lista = (await admin('GET', `/api/clientes/${marcelino.id}/cobrancas-agrupadas`)).corpo.grupos;
    assert.equal(lista[0].estado, 'PARCIAL');
    assert.deepEqual(lista[0].itens.map((i) => i.estado), ['PENDENTE', 'PAGA']);
    assert.equal(lista[0].totalCentavos, g.totalCentavos, 'o retrato do grupo não muda');
    const r = await admin('POST', `/api/clientes/${marcelino.id}/renovar`, { vencimentoAtual: '2026-12-31' });
    assert.equal(r.status, 200);
    lista = (await admin('GET', `/api/clientes/${marcelino.id}/cobrancas-agrupadas`)).corpo.grupos;
    assert.equal(lista[0].estado, 'PAGA');
    // o ciclo já pago não volta para a seleção: o próximo vencimento do Aplicativo é outro e ainda sem cobrança
    const sv = (await admin('GET', `/api/clientes/${marcelino.id}/cobranca-agrupada/servicos`)).corpo.servicos.find((x) => x.contratacaoId === app.id);
    assert.equal(sv.vencimento, '2027-01-10');
    assert.equal(sv.situacaoCiclo, 'SEM_COBRANCA');
  } finally { s.fechar(); }
});

test('renovação ANTECIPADA e individual: só o serviço escolhido avança; o ciclo pago não gera nova cobrança no dia do vencimento', async () => {
  const { s, db, admin, marcelino, app, hosp, espelho } = await cenario();
  try {
    const antes = Object.fromEntries((await admin('GET', `/api/clientes/${marcelino.id}/contratacoes`)).corpo.map((k) => [k.nomeServico, k]));
    // 01/12: o Aplicativo vence em 10/12 e o cliente paga antes
    const r = await admin('POST', `/api/contratacoes/${app.id}/pagamento`, { versao: antes.Aplicativo.versao });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.contratacao.proximoVencimento, '2027-01-10');
    // os outros serviços do cliente NÃO mudam
    const depois = Object.fromEntries((await admin('GET', `/api/clientes/${marcelino.id}/contratacoes`)).corpo.map((k) => [k.nomeServico, k]));
    assert.equal(depois.Hospedagem.proximoVencimento, antes.Hospedagem.proximoVencimento);
    assert.equal(depois.Hospedagem.versao, antes.Hospedagem.versao);
    assert.equal(depois.Painel.proximoVencimento, antes.Painel.proximoVencimento);
    const paga = db.prepare("SELECT estado, vencimento_ref FROM cobrancas WHERE contratacao_id = ?").all(app.id);
    assert.deepEqual(paga.map((c) => [c.estado, c.vencimento_ref]), [['PAGA', '2026-12-10']]);
    // no dia 10/12 (e também em 08/01) o gerador não cria cobrança para o ciclo já pago
    for (const dia of ['2026-12-10T15:00:00Z', '2026-12-11T15:00:00Z']) {
      gerarCobrancasDevidas(db, new Date(dia));
      assert.equal(db.prepare("SELECT COUNT(*) n FROM cobrancas WHERE contratacao_id = ? AND vencimento_ref = '2026-12-10'").get(app.id).n, 1, dia);
    }
    // e a seleção para cobrar não oferece o ciclo pago
    const sel = (await previa(admin, marcelino.id, [app.id])).corpo;
    assert.equal(sel.itens[0].vencimento, '2027-01-10');
    // clique repetido com a MESMA versão: não renova de novo (409 com o estado atual)
    const dupla = await admin('POST', `/api/contratacoes/${app.id}/pagamento`, { versao: antes.Aplicativo.versao });
    assert.equal(dupla.status, 409);
    assert.equal(dupla.corpo.contratacao.proximoVencimento, '2027-01-10');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cobrancas WHERE contratacao_id = ? AND estado = 'PAGA'").get(app.id).n, 1);
    // dois cliques simultâneos no outro serviço: exatamente uma renovação
    const h = antes.Hospedagem;
    const [a, b] = await Promise.all([admin('POST', `/api/contratacoes/${hosp.id}/pagamento`, { versao: h.versao }), admin('POST', `/api/contratacoes/${hosp.id}/pagamento`, { versao: h.versao })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cobrancas WHERE contratacao_id = ? AND estado = 'PAGA'").get(hosp.id).n, 1);
    // o serviço do cadastro (Painel): antecipada soma a partir do vencimento (não perde dias) e repetir não renova de novo
    const e1 = await admin('POST', `/api/clientes/${marcelino.id}/renovar`, { vencimentoAtual: '2026-12-31' });
    assert.equal(e1.status, 200);
    assert.equal(e1.corpo.vencimento, '2027-01-30');
    const e2 = await admin('POST', `/api/clientes/${marcelino.id}/renovar`, { vencimentoAtual: '2026-12-31' });
    assert.equal(e2.status, 409);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cobrancas WHERE contratacao_id = ? AND estado = 'PAGA'").get(espelho.id).n, 1);
  } finally { s.fechar(); }
});

test('mensagem agrupada: sai pelo envio que já existe, identifica TODOS os serviços e o total (WhatsApp de teste)', async () => {
  const { s, db, admin, marcelino, app, espelho } = await cenario();
  try {
    const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
    await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    const p = (await previa(admin, marcelino.id, [espelho.id, app.id])).corpo;
    assert.match(p.texto, /chave Pix: alfa@pix\.com/);
    assert.equal(p.avisos.length, 0);
    const criada = (await criar(admin, marcelino.id, [espelho.id, app.id])).corpo;
    const g = criada.grupo;
    assert.equal(criada.texto, p.texto, 'o texto do grupo criado é o mesmo da prévia (dá para reenviar sem recalcular)');
    assert.equal((await criar(admin, marcelino.id, [espelho.id, app.id])).corpo.texto, p.texto);
    const env = await admin('POST', `/api/clientes/${marcelino.id}/mensagens`, { finalidade: 'cobranca_manual', texto: p.texto, comImagem: false });
    assert.equal(env.status, 200, JSON.stringify(env.corpo));
    const saiu = (await admin('GET', '/api/whatsapp/simulacao')).corpo.itens;
    assert.equal(saiu.length, 1);
    assert.match(saiu[0].texto, /Painel: R\$ 60,00/);
    assert.match(saiu[0].texto, /Aplicativo: R\$ 25,00/);
    assert.match(saiu[0].texto, /Total da cobrança: R\$ 85,00/);
    assert.equal(g.totalCentavos, 8500);
    // clique duplo no envio: a mesma mensagem não sai duas vezes
    assert.equal((await admin('POST', `/api/clientes/${marcelino.id}/mensagens`, { finalidade: 'cobranca_manual', texto: p.texto, comImagem: false })).status, 409);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM mensagens_outbox WHERE estado = 'ENVIADA'").get().n, 1);
  } finally { s.fechar(); }
});

test('modo automático: sem link único para o grupo, a prévia avisa e não inventa link', async () => {
  const { s, db, admin, marcelino, app, espelho } = await cenario();
  try {
    await admin('PUT', '/api/config', { chavePix: null });
    const p = (await previa(admin, marcelino.id, [espelho.id, app.id])).corpo;
    assert.equal(p.avisos[0].codigo, 'SEM_LINK_AGRUPADO');
    assert.doesNotMatch(p.texto, /https?:\/\//);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas_agrupadas WHERE link_pagamento IS NOT NULL').get().n, 0);
  } finally { s.fechar(); }
});

test('isolamento e permissão: outra empresa não vê nem cobra; operador não cria; retrato do grupo não se altera', async () => {
  const { s, db, admin, outro, marcelino, app, espelho } = await cenario();
  try {
    const g = (await criar(admin, marcelino.id, [espelho.id, app.id])).corpo.grupo;
    assert.equal((await previa(outro, marcelino.id, [app.id])).status, 404);
    assert.equal((await criar(outro, marcelino.id, [app.id], 'op-outra-emp')).status, 404);
    assert.equal((await outro('GET', `/api/clientes/${marcelino.id}/cobrancas-agrupadas`)).status, 404);
    assert.equal((await outro('GET', `/api/clientes/${marcelino.id}/cobranca-agrupada/servicos`)).status, 404);
    // serviço de outro cliente da MESMA empresa não entra
    const bia = await criarCliente(admin, { id: espelho.produtoId }, { nome: 'Bia' });
    assert.equal((await previa(admin, bia.id, [app.id])).status, 404);
    // sem login
    const anon = await s.entrar('ninguem@b.com', 'x');
    assert.equal((await previa(anon, marcelino.id, [app.id])).status, 401);
    // operador (sem permissão de enviar mensagem)
    assert.equal((await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' })).status, 201);
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    assert.equal((await previa(op, marcelino.id, [app.id])).status, 403);
    assert.equal((await criar(op, marcelino.id, [app.id], 'op-operador1')).status, 403);
    // o banco recusa reescrever o retrato
    assert.throws(() => db.prepare('UPDATE cobrancas_agrupadas SET total_centavos = 1 WHERE id = ?').run(g.id), /não muda/);
    assert.throws(() => db.prepare('UPDATE cobrancas_agrupadas_itens SET valor_centavos = 1').run(), /não mudam/);
  } finally { s.fechar(); }
});

test('verificar contato: acha o cliente da MESMA empresa pelo telefone normalizado, nunca pelo nome; não grava nada', async () => {
  const { s, db, admin, outro, marcelino } = await cenario();
  try {
    const antes = db.prepare('SELECT COUNT(*) n FROM clientes').get().n;
    const igual = await admin('POST', '/api/clientes/verificar-contato', { contato: '11 91234-5678' });
    assert.equal(igual.status, 200);
    assert.deepEqual(igual.corpo.existentes, [{ id: marcelino.id, nome: 'Marcelino', servicos: 3 }]);
    assert.deepEqual((await admin('POST', '/api/clientes/verificar-contato', { contato: '(11) 99999-0000' })).corpo.existentes, []);
    assert.deepEqual((await admin('POST', '/api/clientes/verificar-contato', { contato: '' })).corpo.existentes, []);
    assert.equal((await admin('POST', '/api/clientes/verificar-contato', { contato: 'lixo' })).status, 400);
    assert.deepEqual((await admin('POST', '/api/clientes/verificar-contato', {})).corpo.existentes, [], 'nome parecido não basta: sem contato, nada é achado');
    // outra empresa com o MESMO número não enxerga este cliente
    assert.deepEqual((await outro('POST', '/api/clientes/verificar-contato', { contato: '11 91234-5678' })).corpo.existentes, []);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM clientes').get().n, antes);
  } finally { s.fechar(); }
});

test('vincular um novo serviço ao cliente existente: um cadastro só, serviços anteriores intactos; recusar não grava nada', async () => {
  const { s, db, admin, marcelino, espelho } = await cenario();
  try {
    const antes = (await admin('GET', `/api/clientes/${marcelino.id}/contratacoes`)).corpo.map((k) => ({ id: k.id, v: k.valorCentavos, p: k.proximoVencimento, ver: k.versao }));
    const clientes0 = db.prepare('SELECT COUNT(*) n FROM clientes').get().n;
    const novo = await admin('POST', `/api/clientes/${marcelino.id}/contratacoes`, { nomeServico: 'Suporte', valorCentavos: 4000, inicio: '2026-12-01', primeiroVencimento: '2026-12-20', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 20, validadeDias: 30 });
    assert.equal(novo.status, 201);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM clientes').get().n, clientes0, 'nenhum cliente novo');
    const depois = (await admin('GET', `/api/clientes/${marcelino.id}/contratacoes`)).corpo;
    assert.equal(depois.length, antes.length + 1);
    for (const a of antes) { const d = depois.find((k) => k.id === a.id); assert.deepEqual([d.valorCentavos, d.proximoVencimento, d.versao], [a.v, a.p, a.ver]); }
    assert.ok(depois.some((k) => k.nomeServico === 'Suporte' && k.valorCentavos === 4000 && k.proximoVencimento === '2026-12-20'));
    assert.equal(espelho.origem, 'CLIENTE_LEGADO');
    // pedido repetido (duplo clique em "vincular"): não duplica o serviço
    const repetido = await admin('POST', `/api/clientes/${marcelino.id}/contratacoes`, { nomeServico: 'Suporte', valorCentavos: 4000, inicio: '2026-12-01', primeiroVencimento: '2026-12-20', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 20, validadeDias: 30 });
    assert.equal(repetido.status, 409);
    assert.equal((await admin('GET', `/api/clientes/${marcelino.id}/contratacoes`)).corpo.length, antes.length + 1);
  } finally { s.fechar(); }
});

test('remover cliente: o histórico financeiro fica; cobrança paga não é apagada e as pendentes são canceladas', async () => {
  const { s, db, admin, marcelino, app, espelho } = await cenario();
  try {
    await criar(admin, marcelino.id, [espelho.id, app.id]);
    const k = (await admin('GET', `/api/contratacoes/${app.id}`)).corpo;
    await admin('POST', `/api/contratacoes/${app.id}/pagamento`, { versao: k.versao });
    const pagas0 = db.prepare("SELECT COUNT(*) n FROM cobrancas WHERE estado = 'PAGA'").get().n;
    const del = await admin('DELETE', `/api/clientes/${marcelino.id}`);
    assert.equal(del.status, 204);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cobrancas WHERE estado = 'PAGA'").get().n, pagas0, 'pagamento nunca é apagado');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM contratacoes').get().n, 3, 'os serviços ficam registrados (cancelados)');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM cobrancas_agrupadas').get().n, 1, 'o grupo (histórico) fica');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM contratacoes WHERE status = 'CANCELADA'").get().n, 3);
    assert.equal((await previa(admin, marcelino.id, [app.id])).status, 404, 'cliente removido não recebe cobrança');
  } finally { s.fechar(); }
});
