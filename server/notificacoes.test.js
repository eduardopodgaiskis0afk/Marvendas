import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente, definirVencimento } from './test-utils.js';
import { classificarPagamento, momentoPorExtenso, montarTexto } from './lib/notificacoes.js';

// T29: notificações do painel. Só fatos estruturados (JSON) no banco; o texto nasce na exibição com dia da semana, data e hora
// no fuso da empresa e o enquadramento antecipada / no vencimento / em atraso. Nome do cliente lido do cadastro (LGPD),
// dinheiro só para quem vê financeiro, uma notificação por cobrança, tudo isolado por empresa.
const AGORA = new Date('2026-11-20T17:32:00Z'); // sexta-feira, 20/11/2026, 14:32 em São Paulo
const relogio = { agora: AGORA };

// ---------- biblioteca ----------
test('enquadramento: compara o DIA do pagamento no fuso da empresa com o vencimento (fronteiras 23:59/00:00 e UTC)', () => {
  const sp = (iso) => classificarPagamento(new Date(iso), '2026-11-20', 'America/Sao_Paulo');
  assert.deepEqual(sp('2026-11-17T15:00:00Z'), { momento: 'ANTECIPADA', diasDiferenca: 3 });
  assert.deepEqual(sp('2026-11-21T02:59:00Z'), { momento: 'NO_VENCIMENTO', diasDiferenca: 0 }, '23:59 em SP ainda é dia 20 (02:59 UTC do dia 21)');
  assert.deepEqual(sp('2026-11-21T03:00:00Z'), { momento: 'EM_ATRASO', diasDiferenca: 1 }, '00:00 em SP já é dia 21');
  assert.deepEqual(sp('2026-11-20T03:00:00Z'), { momento: 'NO_VENCIMENTO', diasDiferenca: 0 }, '00:00 em SP do dia 20');
  assert.deepEqual(sp('2026-11-20T02:59:59Z'), { momento: 'ANTECIPADA', diasDiferenca: 1 }, '23:59:59 em SP do dia 19');
  assert.deepEqual(sp('2026-12-05T12:00:00Z'), { momento: 'EM_ATRASO', diasDiferenca: 15 });
  // outro fuso muda o dia: 02:00 UTC do dia 21 ainda é dia 20 em Manaus (UTC-4)
  assert.equal(classificarPagamento(new Date('2026-11-21T02:00:00Z'), '2026-11-20', 'America/Manaus').momento, 'NO_VENCIMENTO');
});

test('momento por extenso: dia da semana, data e hora no fuso informado', () => {
  assert.equal(momentoPorExtenso(AGORA, 'America/Sao_Paulo'), 'sexta-feira, 20/11/2026 às 14:32');
  assert.equal(momentoPorExtenso(AGORA, 'America/Manaus'), 'sexta-feira, 20/11/2026 às 13:32');
  assert.equal(momentoPorExtenso(new Date('2026-11-21T02:05:00Z'), 'America/Sao_Paulo'), 'sexta-feira, 20/11/2026 às 23:05');
  assert.equal(momentoPorExtenso(new Date('2026-11-21T03:05:00Z'), 'America/Sao_Paulo'), 'sábado, 21/11/2026 às 00:05', 'meia-noite é 00, nunca 24');
});

test('texto da renovação: quem, o quê, quando exato, enquadramento, novo vencimento e (só com permissão) o valor', () => {
  const n = (dados) => ({ tipo: 'RENOVACAO', dados: { servico: 'Academia', valorCentavos: 10050, pagoEm: AGORA.toISOString(), vencimentoRef: '2026-11-23', vencimentoNovo: '2026-12-23', momento: 'ANTECIPADA', diasDiferenca: 3, origem: 'MANUAL', ...dados } });
  const t = montarTexto(n({}), { nomeCliente: 'Carlos', verDinheiro: true });
  assert.equal(t.titulo, 'Cliente renovou');
  assert.equal(t.texto, 'O cliente Carlos renovou Academia. Pago na sexta-feira, 20/11/2026 às 14:32 (antecipado em 3 dias). Novo vencimento: 23/12/2026. Valor: R$ 100,50.');
  assert.ok(!montarTexto(n({}), { nomeCliente: 'Carlos', verDinheiro: false }).texto.includes('R$'), 'operador não vê dinheiro');
  assert.match(montarTexto(n({ momento: 'ANTECIPADA', diasDiferenca: 1 }), { nomeCliente: 'C' }).texto, /antecipado em 1 dia\)/);
  assert.match(montarTexto(n({ momento: 'NO_VENCIMENTO', diasDiferenca: 0 }), { nomeCliente: 'C' }).texto, /\(no dia do vencimento\)/);
  assert.match(montarTexto(n({ momento: 'EM_ATRASO', diasDiferenca: 2 }), { nomeCliente: 'C' }).texto, /\(com 2 dias de atraso\)/);
  assert.match(montarTexto(n({ vencimentoNovo: null }), { nomeCliente: 'C' }).texto, /O serviço foi encerrado\.$/);
  assert.match(montarTexto(n({}), { nomeCliente: null }).texto, /^Um cliente \(cadastro removido\) renovou/);
  assert.match(montarTexto(n({}), { nomeCliente: 'C', fuso: 'America/Manaus' }).texto, /às 13:32/);
});

// ---------- API ----------
async function cenario() {
  relogio.agora = AGORA;
  const s = await subir(() => relogio.agora);
  const admin = await s.novoUsuario('ana@b.com');
  const outro = await s.novoUsuario('bia@b.com');
  const plano = await novoProduto(admin, { nome: 'Academia', valorCentavos: 10000, diasValidade: 30 });
  const carlos = await criarCliente(admin, plano, { nome: 'Carlos' });
  definirVencimento(s, carlos.id, '2026-11-23');
  return { s, admin, outro, plano, carlos };
}
const lista = async (u, q = '') => (await u('GET', `/api/notificacoes${q}`)).corpo;

test('renovar (cadastro): cria UMA notificação estruturada no mesmo instante, com o texto pronto; duplo clique não duplica', async () => {
  const { s, admin, carlos } = await cenario();
  try {
    assert.deepEqual(await lista(admin), { itens: [], naoLidas: 0 });
    const r = await admin('POST', `/api/clientes/${carlos.id}/renovar`, { vencimentoAtual: '2026-11-23' });
    assert.equal(r.status, 200);
    const repetido = await admin('POST', `/api/clientes/${carlos.id}/renovar`, { vencimentoAtual: '2026-11-23' });
    assert.equal(repetido.status, 409);
    const l = await lista(admin);
    assert.equal(l.itens.length, 1);
    assert.equal(l.naoLidas, 1);
    const n = l.itens[0];
    assert.equal(n.tipo, 'RENOVACAO');
    assert.equal(n.lida, false);
    assert.equal(n.clienteId, carlos.id);
    assert.equal(n.texto, 'O cliente Carlos renovou Academia. Pago na sexta-feira, 20/11/2026 às 14:32 (antecipado em 3 dias). Novo vencimento: 23/12/2026. Valor: R$ 100,00.');
    // o banco guarda só fatos (sem texto, sem nome do cliente)
    const linha = s.db.prepare('SELECT * FROM notificacoes_painel').get();
    const dados = JSON.parse(linha.dados);
    assert.deepEqual(Object.keys(dados).sort(), ['diasDiferenca', 'momento', 'origem', 'pagoEm', 'servico', 'valorCentavos', 'vencimentoNovo', 'vencimentoRef']);
    assert.ok(!linha.dados.includes('Carlos'), 'nome do cliente não é copiado');
    assert.deepEqual([dados.momento, dados.diasDiferenca, dados.origem, dados.vencimentoRef, dados.vencimentoNovo], ['ANTECIPADA', 3, 'MANUAL', '2026-11-23', '2026-12-23']);
  } finally { s.fechar(); }
});

test('registrar pagamento de um serviço: notificação com o nome do serviço e o enquadramento (no dia / em atraso)', async () => {
  const { s, admin, carlos } = await cenario();
  try {
    const k = (await admin('POST', `/api/clientes/${carlos.id}/contratacoes`, { nomeServico: 'Yoga', valorCentavos: 8000, inicio: '2026-11-01', primeiroVencimento: '2026-11-20', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 20 })).corpo;
    assert.equal((await admin('POST', `/api/contratacoes/${k.id}/pagamento`, { versao: k.versao })).status, 200);
    let n = (await lista(admin)).itens[0];
    assert.match(n.texto, /^O cliente Carlos renovou Yoga\. Pago na sexta-feira, 20\/11\/2026 às 14:32 \(no dia do vencimento\)\. Novo vencimento: 20\/12\/2026\. Valor: R\$ 80,00\.$/);
    // pagamento atrasado (dia 25, vencimento 20/12 → fica para 20/01, paga em 25/12 = 5 dias de atraso)
    relogio.agora = new Date('2026-12-25T15:00:00Z');
    const atual = (await admin('GET', `/api/contratacoes/${k.id}`)).corpo;
    await admin('POST', `/api/contratacoes/${k.id}/pagamento`, { versao: atual.versao });
    n = (await lista(admin)).itens[0];
    assert.match(n.texto, /\(com 5 dias de atraso\)/);
    assert.equal((await lista(admin)).itens.length, 2);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM notificacoes_painel WHERE cobranca_id IS NULL').get().n, 0, 'toda notificação de renovação aponta a cobrança paga');
  } finally { s.fechar(); }
});

test('ler e marcar: contagem barata, só não lidas, marcar uma, marcar todas, idempotente; mais novas primeiro', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const ids = [];
    for (const nome of ['Ana', 'Beto', 'Caio']) {
      const c = await criarCliente(admin, plano, { nome });
      definirVencimento(s, c.id, '2026-11-23');
      await admin('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: '2026-11-23' });
      ids.push(c.id);
    }
    assert.deepEqual((await admin('GET', '/api/notificacoes/contagem')).corpo, { naoLidas: 3 });
    const l = await lista(admin);
    assert.deepEqual(l.itens.map((n) => n.clienteId), [ids[2], ids[1], ids[0]], 'mais nova primeiro');
    const marcar = await admin('POST', `/api/notificacoes/${l.itens[0].id}/lida`, {});
    assert.equal(marcar.status, 200);
    assert.equal((await admin('POST', `/api/notificacoes/${l.itens[0].id}/lida`, {})).status, 200, 'idempotente');
    assert.equal((await lista(admin)).naoLidas, 2);
    assert.equal((await lista(admin, '?naoLidas=1')).itens.length, 2);
    assert.equal((await lista(admin, '?limite=1')).itens.length, 1);
    assert.equal((await admin('GET', '/api/notificacoes?limite=0')).status, 400);
    assert.equal((await admin('GET', '/api/notificacoes?limite=101')).status, 400);
    assert.equal((await admin('GET', '/api/notificacoes?naoLidas=talvez')).status, 400);
    assert.equal((await admin('POST', '/api/notificacoes/lidas', {})).corpo.marcadas, 2);
    assert.equal((await admin('GET', '/api/notificacoes/contagem')).corpo.naoLidas, 0);
    assert.equal((await admin('POST', '/api/notificacoes/lidas', {})).corpo.marcadas, 0);
    assert.equal((await admin('POST', '/api/notificacoes/abc/lida', {})).status, 404);
    assert.equal((await admin('POST', '/api/notificacoes/99999/lida', {})).status, 404);
  } finally { s.fechar(); }
});

test('isolamento: outra empresa não vê nem marca; o operador vê o aviso, mas sem dinheiro', async () => {
  const { s, admin, outro, carlos } = await cenario();
  try {
    await admin('POST', `/api/clientes/${carlos.id}/renovar`, { vencimentoAtual: '2026-11-23' });
    const id = (await lista(admin)).itens[0].id;
    assert.deepEqual(await lista(outro), { itens: [], naoLidas: 0 });
    assert.equal((await outro('POST', `/api/notificacoes/${id}/lida`, {})).status, 404);
    assert.equal((await outro('POST', '/api/notificacoes/lidas', {})).corpo.marcadas, 0);
    assert.equal((await lista(admin)).naoLidas, 1, 'a outra empresa não marcou nada');

    await admin('POST', '/api/equipe', { nome: 'Operador Um', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    const doOp = await lista(op);
    assert.equal(doOp.itens.length, 1);
    assert.ok(!doOp.itens[0].texto.includes('R$'), 'sem dinheiro para o operador');
    assert.match(doOp.itens[0].texto, /O cliente Carlos renovou Academia/);
    assert.equal((await op('POST', `/api/notificacoes/${id}/lida`, {})).status, 200);
    const sem = await s.entrar('x@y.com', 'nada-nada-1');
    assert.equal((await sem('GET', '/api/notificacoes')).status, 401);
  } finally { s.fechar(); }
});

test('LGPD e fuso: cliente anonimizado some do texto; o fuso da empresa muda a hora exibida', async () => {
  const { s, admin, carlos } = await cenario();
  try {
    await admin('POST', `/api/clientes/${carlos.id}/renovar`, { vencimentoAtual: '2026-11-23' });
    assert.match((await lista(admin)).itens[0].texto, /às 14:32/);
    await admin('PUT', '/api/config', { fuso: 'America/Manaus' });
    assert.match((await lista(admin)).itens[0].texto, /às 13:32/);
    assert.equal((await admin('POST', `/api/clientes/${carlos.id}/anonimizar`, {})).status, 204);
    const t = (await lista(admin)).itens[0].texto;
    assert.match(t, /^Um cliente \(cadastro removido\) renovou Academia/);
    assert.ok(!t.includes('Carlos'));
  } finally { s.fechar(); }
});

test('banco: dados precisam ser objeto JSON; gatilho recusa cliente/cobrança de outra empresa; uma por cobrança', async () => {
  const { s, admin, outro, carlos } = await cenario();
  try {
    await admin('POST', `/api/clientes/${carlos.id}/renovar`, { vencimentoAtual: '2026-11-23' });
    const donoA = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    const donoB = s.db.prepare("SELECT id FROM usuarios WHERE email = 'bia@b.com'").get().id;
    const ins = (...a) => s.db.prepare("INSERT INTO notificacoes_painel (owner_id, tipo, cliente_id, cobranca_id, dados, criada_em) VALUES (?, ?, ?, ?, ?, '2026-11-20T00:00:00Z')").run(...a);
    assert.throws(() => ins(donoA, 'RENOVACAO', null, null, 'texto solto'), /CHECK|constraint/i);
    assert.throws(() => ins(donoA, 'RENOVACAO', null, null, '[1,2]'), /CHECK|constraint/i);
    assert.throws(() => ins(donoA, 'OUTRO', null, null, '{}'), /CHECK|constraint/i);
    assert.throws(() => ins(donoB, 'RENOVACAO', carlos.id, null, '{}'), /fora da empresa/);
    const cob = s.db.prepare('SELECT id FROM cobrancas WHERE owner_id = ?').get(donoA).id;
    assert.throws(() => ins(donoB, 'RENOVACAO', null, cob, '{}'), /fora da empresa/);
    assert.throws(() => ins(donoA, 'RENOVACAO', carlos.id, cob, '{}'), /UNIQUE/, 'já existe a notificação desta cobrança');
    void outro;
  } finally { s.fechar(); }
});
