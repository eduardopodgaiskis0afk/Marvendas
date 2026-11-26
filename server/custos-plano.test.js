import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { calcularLucro } from './lib/custos.js';

// U7: custos do plano (opcional), lucro e margem. Dado administrativo PRIVADO: só quem tem permissão financeira vê; nunca vai para
// mensagem, link de pagamento ou tela de cliente final. O custo é congelado na cobrança quando ela é PAGA (mudar o plano depois
// não reescreve o passado). Custos do plano nunca viram "despesas": entram na apuração só por esse valor congelado.
const AGORA = new Date('2026-11-20T15:00:00Z');
const SVC = (extra = {}) => ({ nomeServico: 'Musculação', valorCentavos: 10000, inicio: '2026-11-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', diaFixo: 10, ...extra });

async function cenario() {
  const s = await subir(() => AGORA);
  const admin = await s.novoUsuario('ana@b.com');
  const dono = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  return { s, admin, dono };
}
const plano = (u, corpo) => u('POST', '/api/produtos', { nome: 'Musculação', valorCentavos: 10000, diasValidade: 30, ...corpo });

test('cálculo: venda, total dos custos, lucro e margem (exemplos do pedido e bordas)', () => {
  assert.deepEqual(calcularLucro(10000, [{ valorCentavos: 1000 }, { valorCentavos: 0 }]), { custoTotalCentavos: 1000, lucroEstimadoCentavos: 9000, margemPercentual: 90 });
  assert.deepEqual(calcularLucro(30000, [{ valorCentavos: 500 }, { valorCentavos: 2000 }, { valorCentavos: 1000 }]), { custoTotalCentavos: 3500, lucroEstimadoCentavos: 26500, margemPercentual: 88.3 });
  assert.deepEqual(calcularLucro(10000, []), { custoTotalCentavos: 0, lucroEstimadoCentavos: 10000, margemPercentual: 100 });
  assert.deepEqual(calcularLucro(10000, [{ valorCentavos: 15000 }]), { custoTotalCentavos: 15000, lucroEstimadoCentavos: -5000, margemPercentual: -50 });
  assert.deepEqual(calcularLucro(0, [{ valorCentavos: 100 }]), { custoTotalCentavos: 100, lucroEstimadoCentavos: -100, margemPercentual: null }, 'sem venda não há margem (nada de Infinity/NaN)');
  assert.deepEqual(calcularLucro(3, [{ valorCentavos: 1 }]), { custoTotalCentavos: 1, lucroEstimadoCentavos: 2, margemPercentual: 66.7 });
  assert.equal(calcularLucro(10000, undefined).custoTotalCentavos, 0);
});

test('plano com custos: a API calcula total, lucro e margem; sem custos o plano continua igual; PUT sem "custos" mantém; [] limpa', async () => {
  const { s, admin } = await cenario();
  try {
    const sem = (await plano(admin, { nome: 'Sem custos' })).corpo;
    assert.deepEqual([sem.custos, sem.custoTotalCentavos, sem.lucroEstimadoCentavos, sem.margemPercentual], [[], 0, 10000, 100]);
    const mus = await plano(admin, { custos: [{ nome: 'Revisão dos equipamentos', valorCentavos: 1000, descricao: 'mensal' }, { nome: 'Outro custo', valorCentavos: 0 }] });
    assert.equal(mus.status, 201, JSON.stringify(mus.corpo));
    assert.deepEqual([mus.corpo.custoTotalCentavos, mus.corpo.lucroEstimadoCentavos, mus.corpo.margemPercentual], [1000, 9000, 90]);
    assert.deepEqual(mus.corpo.custos.map((c) => [c.nome, c.valorCentavos, c.descricao]), [['Revisão dos equipamentos', 1000, 'mensal'], ['Outro custo', 0, null]]);
    const odonto = (await plano(admin, { nome: 'Odonto', valorCentavos: 30000, custos: [{ nome: 'Material', valorCentavos: 500 }, { nome: 'Energia estimada', valorCentavos: 2000 }, { nome: 'Outros', valorCentavos: 1000 }] })).corpo;
    assert.deepEqual([odonto.custoTotalCentavos, odonto.lucroEstimadoCentavos, odonto.margemPercentual], [3500, 26500, 88.3]);
    // listagem traz o mesmo
    const lista = (await admin('GET', '/api/produtos')).corpo;
    assert.deepEqual(lista.find((p) => p.nome === 'Odonto').custos.map((c) => c.nome), ['Material', 'Energia estimada', 'Outros'], 'ordem preservada');
    // editar o preço recalcula; PUT sem custos MANTÉM
    const ed = (await admin('PUT', `/api/produtos/${mus.corpo.id}`, { nome: 'Musculação', valorCentavos: 12000, diasValidade: 30 })).corpo;
    assert.deepEqual([ed.custoTotalCentavos, ed.lucroEstimadoCentavos, ed.custos.length], [1000, 11000, 2]);
    // substituir
    const troca = (await admin('PUT', `/api/produtos/${mus.corpo.id}`, { nome: 'Musculação', valorCentavos: 10000, diasValidade: 30, custos: [{ nome: 'Só um', valorCentavos: 2500 }] })).corpo;
    assert.deepEqual([troca.custos.map((c) => c.nome), troca.custoTotalCentavos], [['Só um'], 2500]);
    // limpar
    const limpo = (await admin('PUT', `/api/produtos/${mus.corpo.id}`, { nome: 'Musculação', valorCentavos: 10000, diasValidade: 30, custos: [] })).corpo;
    assert.deepEqual([limpo.custos, limpo.custoTotalCentavos], [[], 0]);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM produto_custos WHERE produto_id = ?').get(mus.corpo.id).n, 0);
  } finally { s.fechar(); }
});

test('validação dos custos: nada é gravado quando há erro (nem o plano)', async () => {
  const { s, admin } = await cenario();
  try {
    const item = { nome: 'Ok', valorCentavos: 100 };
    for (const [custos, re] of [
      ['texto', /custos/i], [{}, /custos/i], [Array(21).fill(item), /20/], [[{ nome: '', valorCentavos: 1 }], /nome/i], [[{ nome: 'x'.repeat(81), valorCentavos: 1 }], /nome/i],
      [[{ nome: 'a\u0007b', valorCentavos: 1 }], /nome/i], [[{ nome: 'Ok', valorCentavos: -1 }], /valor/i], [[{ nome: 'Ok', valorCentavos: 1.5 }], /valor/i], [[{ nome: 'Ok', valorCentavos: '10' }], /valor/i],
      [[{ nome: 'Ok', valorCentavos: 100000000 }], /valor/i], [[{ nome: 'Ok', valorCentavos: 1, descricao: 'x'.repeat(201) }], /descri/i], [[{ nome: 'Ok', valorCentavos: 1, extra: 1 }], /campo/i], [[null], /custos/i],
    ]) {
      const r = await plano(admin, { nome: 'Ruim', custos });
      assert.equal(r.status, 400, JSON.stringify(custos).slice(0, 50));
      assert.match(r.corpo.erro, re, JSON.stringify(custos).slice(0, 50));
    }
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM produtos WHERE nome = 'Ruim'").get().n, 0);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM produto_custos').get().n, 0);
    // 20 itens é o limite aceito
    assert.equal((await plano(admin, { nome: 'Vinte', custos: Array(20).fill(item) })).status, 201);
    // erro na edição não apaga os custos que já existem
    const p = (await plano(admin, { nome: 'Edita', custos: [item] })).corpo;
    assert.equal((await admin('PUT', `/api/produtos/${p.id}`, { nome: 'Edita', valorCentavos: 100, diasValidade: 30, custos: [{ nome: '', valorCentavos: 1 }] })).status, 400);
    assert.equal((await admin('GET', '/api/produtos')).corpo.find((x) => x.id === p.id).custos.length, 1);
  } finally { s.fechar(); }
});

test('privacidade: operador não recebe custos, lucro nem margem e não edita plano; outra empresa nunca vê', async () => {
  const { s, admin } = await cenario();
  try {
    const p = (await plano(admin, { custos: [{ nome: 'Custo secreto XYZ', valorCentavos: 1000, descricao: 'detalhe XYZ' }] })).corpo;
    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'caio@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('caio@b.com', 'senha-operador-1');
    const lista = (await op('GET', '/api/produtos')).corpo;
    const visto = lista.find((x) => x.id === p.id);
    assert.ok(visto, 'o operador vê o plano');
    for (const k of ['custos', 'custoTotalCentavos', 'lucroEstimadoCentavos', 'margemPercentual', 'receitaCentavos']) assert.ok(!(k in visto), `campo ${k} não vai ao operador`);
    assert.ok(!JSON.stringify(lista).includes('XYZ'));
    assert.equal((await op('PUT', `/api/produtos/${p.id}`, { nome: 'X', valorCentavos: 1, diasValidade: 30, custos: [] })).status, 403);
    const outro = await s.novoUsuario('bia@b.com');
    assert.ok(!JSON.stringify((await outro('GET', '/api/produtos')).corpo).includes('XYZ'));
    // o banco: custo de plano de outra empresa não entra
    const dono2 = s.db.prepare("SELECT id FROM usuarios WHERE email = 'bia@b.com'").get().id;
    assert.throws(() => s.db.prepare("INSERT INTO produto_custos (owner_id, produto_id, nome, valor_centavos, ordem) VALUES (?, ?, 'x', 1, 0)").run(dono2, p.id), /fora da empresa/i);
  } finally { s.fechar(); }
});

test('snapshot: o custo é congelado na cobrança quando ela é PAGA; pendente fica 0; mudar o plano depois não reescreve; plano sem custo ou serviço sem plano = 0', async () => {
  const { s, admin } = await cenario();
  try {
    const p = (await plano(admin, { custos: [{ nome: 'Revisão', valorCentavos: 1000 }, { nome: 'Material', valorCentavos: 500 }] })).corpo;
    const semCusto = await novoProduto(admin, { nome: 'Sem custo', valorCentavos: 8000 });
    const c = await criarCliente(admin, p, { nome: 'Cláudia' });
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").run(c.id);
    const a = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ produtoId: p.id }))).corpo;
    const b = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Yoga', produtoId: semCusto.id, valorCentavos: 8000, primeiroVencimento: '2026-12-20', diaFixo: 20 }))).corpo;
    const avulso = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ nomeServico: 'Avulso', primeiroVencimento: '2026-12-25', diaFixo: 25 }))).corpo;
    const custoDe = (id) => s.db.prepare('SELECT custo_centavos, estado FROM cobrancas WHERE contratacao_id = ? ORDER BY id').all(id).map((x) => ({ ...x }));
    // cobrança PENDENTE (ainda não paga): custo 0
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, produto_id, valor_centavos, vencimento_ref, estado) SELECT owner_id, cliente_id, id, produto_id, valor_centavos, proximo_vencimento, 'PENDENTE' FROM contratacoes WHERE id = ?").run(a.id);
    assert.deepEqual(custoDe(a.id), [{ custo_centavos: 0, estado: 'PENDENTE' }]);
    // o admin muda os custos ANTES do pagamento: vale o custo do dia da venda (1000 + 500 + 700)
    await admin('PUT', `/api/produtos/${p.id}`, { nome: 'Musculação', valorCentavos: 10000, diasValidade: 30, custos: [{ nome: 'Revisão', valorCentavos: 1000 }, { nome: 'Material', valorCentavos: 500 }, { nome: 'Novo', valorCentavos: 700 }] });
    const pg = await admin('POST', `/api/contratacoes/${a.id}/pagamento`, { versao: a.versao });
    assert.equal(pg.status, 200, JSON.stringify(pg.corpo));
    assert.deepEqual(custoDe(a.id).map((x) => [x.estado, x.custo_centavos]), [['PAGA', 2200]]);
    // depois do pagamento, mudar o plano NÃO reescreve o histórico
    await admin('PUT', `/api/produtos/${p.id}`, { nome: 'Musculação', valorCentavos: 10000, diasValidade: 30, custos: [{ nome: 'Só um', valorCentavos: 9999 }] });
    assert.equal(custoDe(a.id)[0].custo_centavos, 2200);
    // o próximo pagamento usa os custos vigentes naquele dia
    const a2 = (await admin('GET', `/api/contratacoes/${a.id}`)).corpo;
    assert.equal((await admin('POST', `/api/contratacoes/${a.id}/pagamento`, { versao: a2.versao })).status, 200);
    assert.deepEqual(custoDe(a.id).map((x) => x.custo_centavos), [2200, 9999]);
    // plano sem custo e serviço sem plano: 0
    for (const k of [b, avulso]) { assert.equal((await admin('POST', `/api/contratacoes/${k.id}/pagamento`, { versao: (await admin('GET', `/api/contratacoes/${k.id}`)).corpo.versao })).status, 200); assert.deepEqual(custoDe(k.id).map((x) => x.custo_centavos), [0]); }
    // cobrança PAGA inserida direto também recebe o custo (garantia do banco)
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, produto_id, valor_centavos, vencimento_ref, estado, pago_em) SELECT owner_id, cliente_id, id, produto_id, valor_centavos, '2027-06-10', 'PAGA', '2026-11-20T15:00:00.000Z' FROM contratacoes WHERE id = ?").run(a.id);
    assert.equal(custoDe(a.id).at(-1).custo_centavos, 9999);
    // a cobrança paga continua imutável (o custo congelado também não muda por UPDATE comum)
    assert.throws(() => s.db.prepare("UPDATE cobrancas SET valor_centavos = 1 WHERE contratacao_id = ? AND estado = 'PAGA'").run(a.id), /imutavel/i);
  } finally { s.fechar(); }
});

test('vazamento: nenhum custo/lucro aparece em clientes, serviços, cobranças, dashboard, templates, mensagem enviada, caixa de simulação ou notificações', async () => {
  const { s, admin } = await cenario();
  try {
    const p = (await plano(admin, { custos: [{ nome: 'Custo secreto XYZ', valorCentavos: 7391, descricao: 'descricao XYZ' }] })).corpo;
    await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com' });
    const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
    await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    const c = await criarCliente(admin, p, { nome: 'Cláudia', contato: '(11) 91234-5678' });
    const k = (await admin('POST', `/api/clientes/${c.id}/contratacoes`, SVC({ produtoId: p.id }))).corpo;
    await admin('POST', `/api/contratacoes/${k.id}/pagamento`, { versao: k.versao });
    const m = await admin('POST', `/api/clientes/${c.id}/mensagens`, { finalidade: 'cobranca_manual', texto: 'Olá Cláudia, aqui é da Academia Alfa. Segue a cobrança.' });
    assert.equal(m.status, 200, JSON.stringify(m.corpo));
    const rotas = [`/api/clientes`, `/api/clientes/${c.id}/ficha`, `/api/clientes/${c.id}/contratacoes`, `/api/contratacoes/${k.id}`, `/api/contratacoes/${k.id}/historico`, `/api/contratacoes/${k.id}/cobrancas`, '/api/cobrancas', '/api/dashboard', '/api/dashboard/lista?tipo=total', '/api/templates', '/api/notificacoes', '/api/whatsapp', '/api/whatsapp/simulacao', '/api/whatsapp/saude', '/api/despesas', '/api/config'];
    for (const r of rotas) {
      const t = JSON.stringify((await admin('GET', r)).corpo);
      assert.ok(!/XYZ|7391|custoTotal|lucroEstimado|margem/i.test(t) || r === '/api/produtos', `vazou em ${r}`);
    }
    const prev = JSON.stringify((await admin('POST', `/api/clientes/${c.id}/mensagens/previa`, {})).corpo);
    assert.ok(!/XYZ|custo|lucro|margem/i.test(prev), 'prévia da mensagem');
    const caixa = s.db.prepare('SELECT texto FROM whatsapp_simulacao').all().map((x) => x.texto).join('\n');
    assert.ok(!/XYZ|custo|lucro|margem|73,91/i.test(caixa), 'texto enviado');
    // o único lugar que mostra é o plano, para o admin
    assert.ok(JSON.stringify((await admin('GET', '/api/produtos')).corpo).includes('XYZ'));
  } finally { s.fechar(); }
});
