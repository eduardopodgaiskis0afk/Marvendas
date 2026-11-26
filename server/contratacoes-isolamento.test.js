import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto } from './test-utils.js';
import { gerarCobrancasDevidas } from './services/cobranca-ciclo.js';

// S7: empresas independentes. A mesma pessoa (mesmo nome E mesmo WhatsApp) em duas empresas são DOIS cadastros sem nenhum
// vínculo; serviço, cobrança, métrica e pagamento de uma nunca aparecem nem mudam na outra. Identificadores são internos
// (nunca derivados de nome ou telefone) e o banco recusa, por gatilho, ligar cobrança/serviço a outra empresa.
const clock = { agora: new Date('2026-12-08T15:00:00Z') };
const relogio = () => clock.agora;
const NOME = 'Cláudia';
const ZAP = '(11) 91234-5678';
const SERVICO = { inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL' };

async function duasEmpresas() {
  clock.agora = new Date('2026-12-08T15:00:00Z');
  const s = await subir(relogio);
  const academia = await s.novoUsuario('academia@b.com');
  const dentista = await s.novoUsuario('dentista@b.com');
  const musculacao = await novoProduto(academia, { nome: 'Musculação', valorCentavos: 10000, diasValidade: 30 });
  const consulta = await novoProduto(dentista, { nome: 'Acompanhamento odontológico', valorCentavos: 30000, diasValidade: 30 });
  const claudiaA = (await academia('POST', '/api/clientes', { nome: NOME, produtoId: musculacao.id, contato: ZAP })).corpo;
  const claudiaB = (await dentista('POST', '/api/clientes', { nome: NOME, produtoId: consulta.id, contato: ZAP })).corpo;
  const kA = (await academia('POST', `/api/clientes/${claudiaA.id}/contratacoes`, { ...SERVICO, nomeServico: 'Musculação 3x', valorCentavos: 10000 })).corpo;
  const kB = (await dentista('POST', `/api/clientes/${claudiaB.id}/contratacoes`, { ...SERVICO, nomeServico: 'Aparelho', valorCentavos: 30000 })).corpo;
  const dono = (email) => s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get(email).id;
  return { s, academia, dentista, claudiaA, claudiaB, kA, kB, donoA: dono('academia@b.com'), donoB: dono('dentista@b.com') };
}

test('mesma pessoa em duas empresas: dois cadastros independentes, sem aviso cruzado, cada um com o seu serviço e o seu preço', async () => {
  const { s, academia, dentista, claudiaA, claudiaB, kA, kB } = await duasEmpresas();
  try {
    assert.notEqual(claudiaA.id, claudiaB.id);
    assert.deepEqual(claudiaB.possiveisDuplicados, [], 'a outra empresa não é "duplicado"');
    const listaA = (await academia('GET', '/api/contratacoes')).corpo;
    const listaB = (await dentista('GET', '/api/contratacoes')).corpo;
    assert.deepEqual(listaA.filter((k) => k.origem === 'MANUAL').map((k) => [k.nomeServico, k.valorCentavos]), [['Musculação 3x', 10000]]);
    assert.deepEqual(listaB.filter((k) => k.origem === 'MANUAL').map((k) => [k.nomeServico, k.valorCentavos]), [['Aparelho', 30000]]);
    assert.ok(listaA.every((k) => k.clienteId === claudiaA.id) && listaB.every((k) => k.clienteId === claudiaB.id));

    // filtrar pelo cliente da outra empresa devolve vazio (nunca o dela)
    assert.deepEqual((await academia('GET', `/api/contratacoes?clienteId=${claudiaB.id}`)).corpo, []);
    assert.equal((await academia('GET', `/api/clientes/${claudiaB.id}/contratacoes`)).status, 404);

    // o serviço de uma empresa nunca é resolvido pela outra, em nenhuma operação
    for (const [metodo, caminho, corpo] of [
      ['GET', `/api/contratacoes/${kB.id}`], ['GET', `/api/contratacoes/${kB.id}/historico`], ['GET', `/api/contratacoes/${kB.id}/cobrancas`],
      ['PATCH', `/api/contratacoes/${kB.id}`, { versao: kB.versao, escopo: 'FUTURAS', valorCentavos: 1 }],
      ['POST', `/api/contratacoes/${kB.id}/suspender`, { versao: kB.versao }], ['POST', `/api/contratacoes/${kB.id}/reativar`, { versao: kB.versao }],
      ['POST', `/api/contratacoes/${kB.id}/cancelar`, { versao: kB.versao }], ['POST', `/api/contratacoes/${kB.id}/pagamento`, { versao: kB.versao }],
      ['POST', `/api/clientes/${claudiaB.id}/contratacoes`, { ...SERVICO, nomeServico: 'X', valorCentavos: 1 }],
    ]) {
      const r = await academia(metodo, caminho, corpo);
      assert.equal(r.status, 404, `${metodo} ${caminho} devolveu ${r.status}`);
    }
    const intacto = (await dentista('GET', `/api/contratacoes/${kB.id}`)).corpo;
    assert.deepEqual([intacto.status, intacto.valorCentavos, intacto.versao, intacto.proximoVencimento], ['ATIVA', 30000, kB.versao, '2026-12-10']);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM contratacao_historico WHERE contratacao_id = ? AND acao <> ?').get(kB.id, 'CRIADA').n, 0);
    void kA;
  } finally { s.fechar(); }
});

test('cobranças e pagamentos: cada empresa gera e recebe só as suas; baixar uma não toca a outra', async () => {
  const { s, academia, dentista, claudiaA, claudiaB, kA, kB, donoA, donoB } = await duasEmpresas();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); // dia do primeiro aviso (10/12 − 3)
    assert.deepEqual(gerarCobrancasDevidas(s.db, clock.agora), { criadas: 2 });
    const cobs = s.db.prepare('SELECT * FROM cobrancas WHERE contratacao_id IN (?, ?) ORDER BY id').all(kA.id, kB.id);
    const deA = cobs.find((c) => c.contratacao_id === kA.id);
    const deB = cobs.find((c) => c.contratacao_id === kB.id);
    assert.deepEqual([deA.owner_id, deA.cliente_id, deA.valor_centavos], [donoA, claudiaA.id, 10000]);
    assert.deepEqual([deB.owner_id, deB.cliente_id, deB.valor_centavos], [donoB, claudiaB.id, 30000]);

    // a receber antes de qualquer pagamento: cada empresa soma só o serviço dela
    clock.agora = new Date('2026-12-08T15:00:00Z');
    assert.equal((await academia('GET', '/api/dashboard')).corpo.financeiro.aReceberCentavos, 10000);
    assert.equal((await dentista('GET', '/api/dashboard')).corpo.financeiro.aReceberCentavos, 30000);
    assert.equal((await academia('GET', '/api/dashboard')).corpo.contadores.total, 1);
    clock.agora = new Date('2026-12-07T15:00:00Z');

    // a academia registra o pagamento DELA
    const r = await academia('POST', `/api/contratacoes/${kA.id}/pagamento`, { versao: kA.versao });
    assert.equal(r.status, 200);
    const depois = s.db.prepare('SELECT id, estado, valor_centavos FROM cobrancas WHERE id IN (?, ?) ORDER BY id').all(deA.id, deB.id).map((c) => ({ ...c }));
    assert.deepEqual(depois, [{ id: deA.id, estado: 'PAGA', valor_centavos: 10000 }, { id: deB.id, estado: 'PENDENTE', valor_centavos: 30000 }]);
    assert.equal((await dentista('GET', `/api/contratacoes/${kB.id}`)).corpo.versao, kB.versao, 'o serviço do dentista nem teve a versão mexida');

    // lista de cobranças do serviço: só as do serviço, só para quem é da empresa
    assert.equal((await dentista('GET', `/api/contratacoes/${kB.id}/cobrancas`)).corpo.length, 1);
    assert.equal((await academia('GET', `/api/contratacoes/${kB.id}/cobrancas`)).status, 404);

    // Dashboard: números independentes (a academia recebeu 100, o dentista nada)
    clock.agora = new Date('2026-12-08T15:00:00Z');
    const dA = (await academia('GET', '/api/dashboard')).corpo;
    const dB = (await dentista('GET', '/api/dashboard')).corpo;
    assert.equal(dA.financeiro.recebidoCentavos, 10000);
    assert.equal(dB.financeiro.recebidoCentavos, 0);
    assert.deepEqual(dA.transacoes.map((t) => t.cliente), [NOME]);
    assert.equal(dB.transacoes.length, 0);
    assert.equal(dB.financeiro.aReceberCentavos, 30000, 'a receber do dentista só soma os serviços dele');
  } finally { s.fechar(); }
});

test('identificadores: internos e sem ligação com nome ou telefone; editar nome/telefone não mexe em nenhum id', async () => {
  const { s, academia, claudiaA, claudiaB, kA } = await duasEmpresas();
  try {
    for (const id of [claudiaA.id, claudiaB.id, kA.id]) assert.ok(Number.isSafeInteger(id) && id > 0);
    assert.ok(![claudiaA.id, claudiaB.id, kA.id].some((id) => String(id).includes('91234') || String(id).includes('5678')));
    // trocar nome e telefone: o cadastro, o serviço e a ligação entre eles seguem os mesmos
    const ed = await academia('PUT', `/api/clientes/${claudiaA.id}`, { nome: 'Cláudia Souza', produtoId: claudiaA.produtoId, contato: '(21) 98888-7777' });
    assert.equal(ed.status, 200);
    assert.equal(ed.corpo.id, claudiaA.id);
    const k = (await academia('GET', `/api/contratacoes/${kA.id}`)).corpo;
    assert.equal(k.clienteId, claudiaA.id);
    // dois cadastros com nome E telefone idênticos na MESMA empresa: continuam dois, cada um com id e serviços próprios
    const um = (await academia('POST', '/api/clientes', { nome: 'Igual', produtoId: claudiaA.produtoId, contato: ZAP })).corpo;
    const dois = (await academia('POST', '/api/clientes', { nome: 'Igual', produtoId: claudiaA.produtoId, contato: ZAP })).corpo;
    assert.notEqual(um.id, dois.id);
    assert.deepEqual(dois.possiveisDuplicados.map((d) => d.id), [um.id], 'só avisa; não mescla');
    const sA = (await academia('GET', `/api/clientes/${um.id}/contratacoes`)).corpo;
    const sB = (await academia('GET', `/api/clientes/${dois.id}/contratacoes`)).corpo;
    assert.ok(sA.every((x) => x.clienteId === um.id) && sB.every((x) => x.clienteId === dois.id));
    // a tabela de serviços não guarda nome nem telefone do cliente (só o id interno)
    const colunas = s.db.prepare("SELECT name FROM pragma_table_info('contratacoes')").all().map((c) => c.name);
    for (const proibida of ['contato', 'contato_hash', 'telefone', 'whatsapp', 'cliente_nome']) assert.ok(!colunas.includes(proibida), `contratacoes não deve ter ${proibida}`);
    const colCob = s.db.prepare("SELECT name FROM pragma_table_info('cobrancas')").all().map((c) => c.name);
    for (const proibida of ['contato', 'contato_hash', 'telefone', 'whatsapp', 'cliente_nome']) assert.ok(!colCob.includes(proibida), `cobrancas não deve ter ${proibida}`);
  } finally { s.fechar(); }
});

test('banco: gatilhos recusam ligar serviço, cobrança ou ajuste a outra empresa, mesmo por SQL direto', async () => {
  const { s, claudiaA, claudiaB, kA, kB, donoA, donoB } = await duasEmpresas();
  try {
    const tenta = (sql, ...args) => assert.throws(() => s.db.prepare(sql).run(...args), /fora d|imutaveis|imutáveis|fora da/i);
    // cobrança da empresa A apontando para o serviço da B (e vice-versa)
    tenta("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado) VALUES (?, ?, ?, 100, '2026-12-10', 'PENDENTE')", donoA, claudiaA.id, kB.id);
    tenta("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado) VALUES (?, ?, ?, 100, '2026-12-10', 'PENDENTE')", donoB, claudiaB.id, kA.id);
    // cliente de uma empresa com serviço de outra
    tenta("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado) VALUES (?, ?, ?, 100, '2026-12-10', 'PENDENTE')", donoA, claudiaB.id, kA.id);
    // serviço com cliente de outra empresa
    tenta("INSERT INTO contratacoes (owner_id, cliente_id, origem, nome_servico, valor_centavos, inicio, validade_inicio, primeiro_vencimento, proximo_vencimento, modalidade, status) VALUES (?, ?, 'MANUAL', 'X', 1, '2026-12-01', '2026-12-01', '2026-12-10', '2026-12-10', 'UNICA', 'ATIVA')", donoA, claudiaB.id);
    // mudar o dono ou o cliente de um serviço existente
    tenta('UPDATE contratacoes SET owner_id = ? WHERE id = ?', donoB, kA.id);
    tenta('UPDATE contratacoes SET cliente_id = ? WHERE id = ?', claudiaB.id, kA.id);
    // ajuste "só a próxima" da A sobre serviço da B
    tenta('INSERT INTO contratacao_ajustes (owner_id, contratacao_id, valor_centavos, criado_em) VALUES (?, ?, 1, ?)', donoA, kB.id, new Date().toISOString());
    // histórico é append-only (ninguém reescreve o passado)
    assert.throws(() => s.db.prepare('UPDATE contratacao_historico SET acao = ? WHERE contratacao_id = ?').run('CANCELADA', kA.id), /append-only/);
    assert.throws(() => s.db.prepare('DELETE FROM contratacao_historico WHERE contratacao_id = ?').run(kA.id), /append-only/);
  } finally { s.fechar(); }
});

test('a régua de cobrança trabalha por empresa: serviço suspenso numa empresa não afeta a outra e o gerador não mistura donos', async () => {
  const { s, academia, kA, kB, donoA, donoB } = await duasEmpresas();
  try {
    await academia('POST', `/api/contratacoes/${kA.id}/suspender`, { versao: kA.versao });
    clock.agora = new Date('2026-12-07T15:00:00Z');
    assert.deepEqual(gerarCobrancasDevidas(s.db, clock.agora), { criadas: 1 });
    const c = s.db.prepare('SELECT owner_id, contratacao_id FROM cobrancas WHERE contratacao_id IN (?, ?)').all(kA.id, kB.id).map((x) => ({ ...x }));
    assert.deepEqual(c, [{ owner_id: donoB, contratacao_id: kB.id }]);
    assert.notEqual(donoA, donoB);
  } finally { s.fechar(); }
});
