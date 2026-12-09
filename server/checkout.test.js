import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, ORIGEM } from './test-utils.js';
import { abrirBanco } from './db.js';
import { MIGRACOES } from './bancos.js';
import { criarBancoFake } from './lib/bank/fake.js';
import { criarPlano } from './lib/planos-sistema.js';
import { criarPedido, limparPedidos } from './lib/checkout.js';

// T17: checkout -> pedido (snapshot) -> webhook assinado -> convite -> conta ATIVA. Idempotência, valor divergente,
// e-mail existente sem vazamento, expiração e limpeza.
const SEGREDO = 'segredo-de-teste-do-webhook-0123456789';
const PLANO = { nome: 'Profissional', precoCentavos: 9900, duracaoQtd: 1, duracaoUnidade: 'MESES', limiteClientes: 50, funcionalidades: ['A'] };
const COMPRADOR = (planoId, extra = {}) => ({ planoId, nome: 'Marina Costa', email: 'marina@loja.com', whatsapp: '(11) 91234-5678', ...extra });
const espera = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function ambiente(opcoes = {}) {
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  const banco = criarBancoFake({ segredo: SEGREDO });
  const enviados = [];
  const email = { enviar: async (m) => { enviados.push(m); } };
  const relogio = { agora: new Date('2026-12-01T15:00:00Z') };
  const app = await subir(() => relogio.agora, { plataforma, banco, bancoSimulado: true, email, ...opcoes });
  const plano = criarPlano(plataforma, PLANO, relogio.agora);
  let cookie;
  const chamar = async (m, c, corpo, cab = {}) => {
    // criar pedido exige sessão: as chamadas de teste entram numa conta (passe `semSessao` para testar o visitante)
    if (m === 'POST' && c === '/api/checkout' && !cab.semSessao) cab = { ...cab, Origin: ORIGEM, Cookie: (cookie ??= await app.cookieDe('comprador-sessao@loja.com')) };
    delete cab.semSessao;
    const r = await fetch(`${app.base}${c}`, { method: m, headers: { 'Content-Type': 'application/json', ...cab }, body: corpo === undefined ? undefined : typeof corpo === 'string' ? corpo : JSON.stringify(corpo) });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = t; }
    return { status: r.status, corpo: j };
  };
  const webhook = (evento, assinatura) => {
    const bruto = JSON.stringify(evento);
    return chamar('POST', '/api/checkout/webhook', bruto, { 'x-assinatura': assinatura ?? banco.assinar(Buffer.from(bruto)) });
  };
  const comprar = async (extra) => {
    const r = await chamar('POST', '/api/checkout', COMPRADOR(plano.id, extra));
    const ped = plataforma.prepare('SELECT * FROM pedidos_checkout ORDER BY id DESC LIMIT 1').get();
    return { r, ped };
  };
  return { app, plataforma, banco, enviados, relogio, plano, chamar, webhook, comprar, fechar: () => app.fechar() };
}

test('compra: pedido com snapshot do servidor; o corpo não define preço; plano inativo/oculto não vende', async () => {
  const a = await ambiente();
  try {
    const { r, ped } = await a.comprar();
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pix.valorCentavos, 9900);
    assert.ok(r.corpo.pix.copiaECola.includes(ped.id_externo));
    assert.deepEqual([ped.preco_centavos, ped.duracao_dias, ped.limite_clientes, ped.estado, ped.plano_nome], [9900, 30, 50, 'AGUARDANDO', 'Profissional']);
    assert.equal(ped.whatsapp, '11912345678');
    assert.ok(!JSON.stringify(ped).includes(r.corpo.pedido), 'o token não fica guardado em claro');
    // o corpo não pode trazer preço
    assert.equal((await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id, { precoCentavos: 1 }))).status, 400);
    // mudar o plano depois não altera o pedido já feito (snapshot)
    a.plataforma.prepare('UPDATE planos_sistema SET preco_centavos = 100 WHERE id = ?').run(a.plano.id);
    assert.equal(a.plataforma.prepare('SELECT preco_centavos FROM pedidos_checkout WHERE id = ?').get(ped.id).preco_centavos, 9900);
    // plano inexistente, inativo, fora da vitrine e gratuito
    assert.equal((await a.chamar('POST', '/api/checkout', COMPRADOR(999))).status, 404);
    a.plataforma.prepare('UPDATE planos_sistema SET ativo = 0 WHERE id = ?').run(a.plano.id);
    assert.equal((await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id))).status, 404);
    a.plataforma.prepare('UPDATE planos_sistema SET ativo = 1, vitrine = 0 WHERE id = ?').run(a.plano.id);
    assert.equal((await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id))).status, 404);
    a.plataforma.prepare('UPDATE planos_sistema SET vitrine = 1, preco_centavos = 0 WHERE id = ?').run(a.plano.id);
    assert.equal((await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id))).status, 409);
  } finally { a.fechar(); }
});

test('compra: valida cada campo e não grava nada em caso de erro', async () => {
  const a = await ambiente();
  try {
    for (const extra of [{ nome: '' }, { nome: 'x' }, { nome: 'a'.repeat(101) }, { nome: 'a\u0007b' }, { email: 'sem-arroba' }, { email: 'a@b' }, { email: 'a'.repeat(250) + '@x.com' }, { whatsapp: '123' }, { whatsapp: 'abcdefghijk' }, { whatsapp: '1'.repeat(16) }, { planoId: '1' }, { planoId: 0 }]) {
      assert.equal((await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id, extra))).status, 400, JSON.stringify(extra).slice(0, 60));
    }
    assert.equal((await a.chamar('POST', '/api/checkout', [])).status, 400);
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM pedidos_checkout').get().n, 0);
  } finally { a.fechar(); }
});

test('pagamento por webhook assinado: pedido PAGO, convite criado e enviado por e-mail; comprador define a senha e a conta nasce ATIVA com o contrato', async () => {
  const a = await ambiente();
  try {
    const { r, ped } = await a.comprar();
    assert.equal((await a.chamar('GET', `/api/checkout/pedido/${r.corpo.pedido}`)).corpo.estado, 'AGUARDANDO');
    const w = await a.webhook({ eventoId: 'evt-0001', idExterno: ped.id_externo, valorCentavos: 9900 });
    assert.equal(w.status, 200);
    await espera();
    const st = (await a.chamar('GET', `/api/checkout/pedido/${r.corpo.pedido}`)).corpo;
    assert.deepEqual(st, { estado: 'PAGO', planoNome: 'Profissional' });
    assert.equal(a.enviados.length, 1);
    assert.equal(a.enviados[0].para, 'marina@loja.com');
    const token = /#convite\/([A-Za-z0-9_-]+)/.exec(a.enviados[0].texto)[1];
    assert.ok(a.plataforma.prepare('SELECT enviado_em FROM convites_ativacao').get().enviado_em);
    // o comprador escolhe a PRÓPRIA senha
    const ac = await a.chamar('POST', '/api/convite/aceitar', { token, senha: 'minha-senha-forte-1' });
    assert.equal(ac.status, 201, JSON.stringify(ac.corpo));
    const conta = a.plataforma.prepare('SELECT plano_nome, valor_centavos, duracao_dias, vence_em, status FROM contas ORDER BY id DESC LIMIT 1').get();
    assert.deepEqual({ ...conta }, { plano_nome: 'Profissional', valor_centavos: 9900, duracao_dias: 30, vence_em: '2026-12-31', status: 'ATIVO' });
    assert.equal(a.plataforma.prepare('SELECT limite FROM uso_conta ORDER BY conta_id DESC LIMIT 1').get().limite, 50);
    const l = await a.app.entrar('marina@loja.com', 'minha-senha-forte-1');
    assert.ok(l);
    assert.equal(a.plataforma.prepare("SELECT count(*) n FROM audit_log WHERE acao = 'pedido_pago'").get().n, 1);
  } finally { a.fechar(); }
});

test('webhook repetido (mesmo evento ou outro evento do mesmo pedido) = UMA ativação e UM e-mail', async () => {
  const a = await ambiente();
  try {
    const { ped } = await a.comprar();
    const ev = { eventoId: 'evt-rep-1', idExterno: ped.id_externo, valorCentavos: 9900 };
    await Promise.all([a.webhook(ev), a.webhook(ev), a.webhook(ev)]);
    assert.equal((await a.webhook({ ...ev, eventoId: 'evt-rep-2' })).status, 200);
    await espera();
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM convites_ativacao').get().n, 1);
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM pagamentos_manuais').get().n, 1);
    assert.equal(a.enviados.length, 1);
    assert.equal(a.plataforma.prepare("SELECT count(*) n FROM audit_log WHERE acao = 'pedido_pago'").get().n, 1);
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM eventos_pagamento').get().n, 2);
  } finally { a.fechar(); }
});

test('webhook: assinatura inválida/ausente é recusada e nada muda; evento de cobrança desconhecida é ignorado', async () => {
  const a = await ambiente();
  try {
    const { ped } = await a.comprar();
    const ev = { eventoId: 'evt-x-1', idExterno: ped.id_externo, valorCentavos: 9900 };
    assert.equal((await a.webhook(ev, '0'.repeat(64))).status, 401);
    assert.equal((await a.webhook(ev, 'zz')).status, 401);
    assert.equal((await a.chamar('POST', '/api/checkout/webhook', JSON.stringify(ev))).status, 401, 'sem assinatura');
    // assinatura de OUTRO corpo
    const outro = criarBancoFake({ segredo: 'outro-segredo-qualquer-123456' });
    assert.equal((await a.webhook(ev, outro.assinar(Buffer.from(JSON.stringify(ev))))).status, 401, 'segredo errado');
    // corpo adulterado depois de assinar
    const bruto = JSON.stringify(ev);
    const assinatura = a.banco.assinar(Buffer.from(bruto));
    assert.equal((await a.chamar('POST', '/api/checkout/webhook', bruto.replace('9900', '1'), { 'x-assinatura': assinatura })).status, 401);
    // assinado mas com corpo sem sentido
    const lixo = Buffer.from('nao-e-json');
    assert.equal((await a.chamar('POST', '/api/checkout/webhook', 'nao-e-json', { 'x-assinatura': a.banco.assinar(lixo) })).status, 400, 'JSON inválido nem chega à rota');
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM eventos_pagamento').get().n, 0);
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_checkout').get().estado, 'AGUARDANDO');
    // cobrança desconhecida: 200 neutro, nada criado
    assert.equal((await a.webhook({ eventoId: 'evt-x-2', idExterno: 'fake_desconhecida', valorCentavos: 9900 })).status, 200);
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM convites_ativacao').get().n, 0);
  } finally { a.fechar(); }
});

test('valor pago diferente do pedido (a menos ou a mais) vai para REVISAO_MANUAL e não ativa', async () => {
  const a = await ambiente();
  try {
    for (const [i, valor] of [[1, 9899], [2, 9901]]) {
      const { r, ped } = await a.comprar({ email: `c${i}@loja.com` });
      await a.webhook({ eventoId: `evt-v-${i}`, idExterno: ped.id_externo, valorCentavos: valor });
      const p = a.plataforma.prepare('SELECT estado, motivo_revisao, valor_pago_centavos, convite_id FROM pedidos_checkout WHERE id = ?').get(ped.id);
      assert.deepEqual({ ...p }, { estado: 'REVISAO_MANUAL', motivo_revisao: 'valor pago diferente do pedido', valor_pago_centavos: valor, convite_id: null });
      assert.deepEqual((await a.chamar('GET', `/api/checkout/pedido/${r.corpo.pedido}`)).corpo, { estado: 'EM_ANALISE', planoNome: 'Profissional' }, 'o comprador não vê o motivo interno');
    }
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM convites_ativacao').get().n, 0);
    assert.equal(a.enviados.length, 0);
  } finally { a.fechar(); }
});

test('e-mail que já tem conta: o pedido nasce igual (sem revelar nada) e o pagamento vai para REVISAO_MANUAL; convite pendente também', async () => {
  const a = await ambiente();
  try {
    await a.app.novoUsuario('existe@loja.com');
    const novo = await a.comprar({ email: 'novinho@loja.com' });
    const existente = await a.comprar({ email: 'existe@loja.com' });
    assert.equal(existente.r.status, novo.r.status);
    assert.deepEqual(Object.keys(existente.r.corpo).sort(), Object.keys(novo.r.corpo).sort());
    assert.equal((await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id, { email: 'EXISTE@loja.com ' }))).status, 201, 'caixa/espaço não mudam a resposta');
    await a.webhook({ eventoId: 'evt-e-1', idExterno: existente.ped.id_externo, valorCentavos: 9900 });
    assert.equal(a.plataforma.prepare('SELECT motivo_revisao FROM pedidos_checkout WHERE id = ?').get(existente.ped.id).motivo_revisao, 'e-mail já possui conta');
    // dois pedidos pagos do mesmo e-mail novo: o segundo cai em revisão (um convite pendente por e-mail)
    const p1 = novo.ped;
    const p2 = (await a.comprar({ email: 'novinho@loja.com' })).ped;
    await a.webhook({ eventoId: 'evt-e-2', idExterno: p1.id_externo, valorCentavos: 9900 });
    await a.webhook({ eventoId: 'evt-e-3', idExterno: p2.id_externo, valorCentavos: 9900 });
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_checkout WHERE id = ?').get(p1.id).estado, 'PAGO');
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_checkout WHERE id = ?').get(p2.id).estado, 'REVISAO_MANUAL');
    await espera();
    assert.equal(a.enviados.length, 1);
  } finally { a.fechar(); }
});

test('pedido expirado: pagamento tardio vai para revisão; limpeza expira pendentes e apaga os antigos', async () => {
  const a = await ambiente();
  try {
    const { r, ped } = await a.comprar();
    a.relogio.agora = new Date('2026-12-02T15:00:01Z'); // 24 h e 1 s depois
    assert.equal((await a.chamar('GET', `/api/checkout/pedido/${r.corpo.pedido}`)).corpo.estado, 'EXPIRADO');
    await a.webhook({ eventoId: 'evt-t-1', idExterno: ped.id_externo, valorCentavos: 9900 });
    assert.equal(a.plataforma.prepare('SELECT motivo_revisao FROM pedidos_checkout WHERE id = ?').get(ped.id).motivo_revisao, 'pago depois de o pedido expirar');
    // limpeza
    const b = await a.comprar({ email: 'b@loja.com' });
    const c = await a.comprar({ email: 'c@loja.com' });
    void b;
    a.relogio.agora = new Date('2026-12-04T00:00:00Z');
    let l = limparPedidos(a.plataforma, a.relogio.agora);
    assert.deepEqual(l, { expirados: 2, apagados: 0 });
    assert.equal(a.plataforma.prepare("SELECT count(*) n FROM pedidos_checkout WHERE estado = 'EXPIRADO'").get().n, 2);
    a.relogio.agora = new Date('2026-12-12T00:00:00Z'); // passou do expurgo (7 dias após a expiração)
    l = limparPedidos(a.plataforma, a.relogio.agora);
    assert.deepEqual(l, { expirados: 0, apagados: 2 });
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM pedidos_checkout').get().n, 1, 'o pedido em revisão (dinheiro recebido) nunca é apagado');
    void c;
  } finally { a.fechar(); }
});

test('status do pedido: token desconhecido/malformado = 404; sem banco configurado a venda responde 503; simulação só quando habilitada', async () => {
  const a = await ambiente();
  try {
    assert.equal((await a.chamar('GET', '/api/checkout/pedido/naoexistenaoexistenaoexiste')).status, 404);
    assert.equal((await a.chamar('GET', '/api/checkout/pedido/curto')).status, 404);
    const { r, ped } = await a.comprar();
    // a simulação passa pela mesma regra do webhook
    assert.equal((await a.chamar('POST', `/api/checkout/pedido/${r.corpo.pedido}/simular-pagamento`, {})).status, 200);
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_checkout WHERE id = ?').get(ped.id).estado, 'PAGO');
    assert.equal((await a.chamar('POST', '/api/checkout/pedido/naoexistenaoexistenaoexiste/simular-pagamento', {})).status, 404);
  } finally { a.fechar(); }
  const sem = await ambiente({ banco: null });
  try {
    assert.equal((await sem.chamar('POST', '/api/checkout', COMPRADOR(sem.plano.id))).status, 503);
    assert.equal((await sem.chamar('POST', '/api/checkout/webhook', '{}', { 'x-assinatura': '0'.repeat(64) })).status, 503);
  } finally { sem.fechar(); }
  const real = await ambiente({ bancoSimulado: false });
  try {
    const { r } = await real.comprar();
    assert.equal((await real.chamar('POST', `/api/checkout/pedido/${r.corpo.pedido}/simular-pagamento`, {})).status, 404, 'rota de simulação não existe quando desligada');
  } finally { real.fechar(); }
});

test('banco falso: só aceita segredo longo e confere assinatura em tempo constante', () => {
  assert.throws(() => criarBancoFake({ segredo: 'curto' }), /segredo/);
  const b = criarBancoFake({ segredo: SEGREDO });
  const corpo = Buffer.from(JSON.stringify({ eventoId: 'e-123', idExterno: 'x', valorCentavos: 5 }));
  assert.deepEqual(b.lerWebhook(corpo, b.assinar(corpo)), { eventoId: 'e-123', idExterno: 'x', valorCentavos: 5 });
  assert.throws(() => b.lerWebhook(corpo, b.assinar(Buffer.from('x'))), /assinatura/);
  assert.throws(() => b.lerWebhook('texto', b.assinar(corpo)), /assinatura/);
  const frac = Buffer.from(JSON.stringify({ eventoId: 'e-123', idExterno: 'x', valorCentavos: 5.5 }));
  assert.throws(() => b.lerWebhook(frac, b.assinar(frac)), /evento/);
});

test('limite de pedidos por IP: excedente recebe 429 (compra e renovação dividem o mesmo limite)', async () => {
  const a = await ambiente({ limites: { checkout: { limit: 3 } } });
  try {
    const codigos = [];
    for (let i = 0; i < 5; i++) codigos.push((await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id, { email: `l${i}@loja.com` }))).status);
    assert.deepEqual(codigos, [201, 201, 201, 429, 429]);
    const u = await a.app.novoUsuario('renova@loja.com');
    assert.equal((await u('POST', '/api/assinatura/renovar', { planoId: a.plano.id })).status, 429, 'o mesmo IP já estourou o limite de pedidos');
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM pedidos_checkout').get().n, 3);
  } finally { a.fechar(); }
});

test('erro inesperado ao aplicar o pagamento NÃO consome o evento: a reentrega do banco ativa normalmente', async () => {
  const a = await ambiente();
  try {
    const { ped } = await a.comprar();
    const ev = { eventoId: 'evt-retry-1', idExterno: ped.id_externo, valorCentavos: 9900 };
    // simula um erro de banco (ex.: ocupado) no meio da aplicação
    a.plataforma.exec("CREATE TRIGGER falha_teste BEFORE INSERT ON convites_ativacao BEGIN SELECT RAISE(ABORT, 'banco ocupado'); END");
    assert.equal((await a.webhook(ev)).status, 500);
    assert.equal(a.plataforma.prepare('SELECT count(*) n FROM eventos_pagamento').get().n, 0, 'o evento foi desfeito');
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_checkout WHERE id = ?').get(ped.id).estado, 'AGUARDANDO');
    a.plataforma.exec('DROP TRIGGER falha_teste');
    assert.equal((await a.webhook(ev)).status, 200, 'o banco reenvia o MESMO evento');
    await espera();
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_checkout WHERE id = ?').get(ped.id).estado, 'PAGO');
    assert.equal(a.enviados.length, 1);
  } finally { a.fechar(); }
});

test('simulação NUNCA existe com producao=true, mesmo com bancoSimulado=true (falha fechada)', async () => {
  const a = await ambiente({ producao: true, bancoSimulado: true, custoBcrypt: 12 });
  try {
    // em produção o cadastro é fechado (não há como entrar por aqui): o pedido é criado direto pela regra de negócio
    const pedido = await criarPedido(a.plataforma, a.banco, COMPRADOR(a.plano.id), a.relogio.agora);
    assert.equal((await a.chamar('POST', `/api/checkout/pedido/${pedido.token}/simular-pagamento`, {})).status, 404);
  } finally { a.fechar(); }
});

test('compra exige login: visitante recebe 401 e nenhum pedido/cobrança é criado; com sessão a compra segue', async () => {
  const a = await ambiente();
  try {
    const pedidos = () => a.plataforma.prepare('SELECT COUNT(*) AS n FROM pedidos_checkout').get().n;
    // sem cookie, cookie inventado e cookie de outra aplicação: todos barrados antes de qualquer cobrança
    for (const cab of [{ semSessao: true }, { semSessao: true, Origin: ORIGEM, Cookie: 'sid=inventado' }]) {
      const r = await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id), cab);
      assert.equal(r.status, 401, JSON.stringify(r.corpo));
    }
    assert.equal(pedidos(), 0, 'nenhum pedido criado');
    // o visitante continua podendo CONSULTAR um pedido pelo token e o webhook assinado do banco segue sem sessão
    assert.equal((await a.chamar('GET', '/api/checkout/pedido/token-inexistente', undefined, { semSessao: true })).status, 404);
    // logado, a mesma compra passa
    assert.equal((await a.chamar('POST', '/api/checkout', COMPRADOR(a.plano.id))).status, 201);
    assert.equal(pedidos(), 1);
  } finally { a.fechar(); }
});
