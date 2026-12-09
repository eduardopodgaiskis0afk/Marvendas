import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { subir, ORIGEM } from './test-utils.js';
import { abrirBanco } from './db.js';
import { MIGRACOES } from './bancos.js';
import { criarPlano } from './lib/planos-sistema.js';
import { BASE_PADRAO, cpfValido, criarBancoMisticPay, ErroProvedor } from './lib/bank/misticpay.js';
import { verificarAmbiente } from './config-processo.js';

// Integração MisticPay: o servidor fala com a API documentada (create/check), com Basic Auth do par pk/sk, envia o valor DO PLANO
// (nunca do navegador), e só considera pago quando a CONSULTA autenticada diz COMPLETO. O webhook não é assinado na MisticPay:
// aqui ele só dispara a consulta. Um servidor falso faz o papel da MisticPay e registra tudo o que recebeu.
const PK = 'pk_teste_0123456789abcdef';
const SK = 'sk_teste_SEGREDO_nunca_vaza_987654';
const CPF = '52998224725'; // CPF válido de exemplo (dígitos verificadores corretos)
const PLANO = { nome: 'Plus', precoCentavos: 3999, duracaoQtd: 1, duracaoUnidade: 'MESES', limiteClientes: 50, funcionalidades: ['A'] };

// MisticPay falsa: guarda as requisições e responde conforme o estado que o teste definir.
async function provedorFalso() {
  const recebidas = [];
  const transacoes = new Map(); // id -> { estado, valor }
  let falharCriacao = null;
  let seq = 31484480;
  const servidor = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (c) => { corpo += c; });
    req.on('end', () => {
      const json = corpo ? JSON.parse(corpo) : null;
      recebidas.push({ metodo: req.method, caminho: req.url, autorizacao: req.headers.authorization, tipo: req.headers['content-type'], corpo: json });
      const responder = (status, dados) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(dados)); };
      if (req.headers.authorization !== `Basic ${Buffer.from(`${PK}:${SK}`).toString('base64')}`) return responder(401, { code: 'INVALID_API_CREDENTIAL', message: 'Credencial inválida', statusCode: 401, details: null, requestId: 'r1' });
      if (req.method === 'POST' && req.url === '/api/transactions/create') {
        if (falharCriacao) return responder(falharCriacao, { code: 'INTERNAL_ERROR', message: 'erro', statusCode: falharCriacao, details: null, requestId: 'r2' });
        seq += 1;
        const id = String(seq);
        transacoes.set(id, { estado: 'PENDENTE', valor: json.amount });
        return responder(200, { message: 'Transação criada com sucesso', data: { transactionId: id, payer: { name: json.payerName, document: json.payerDocument }, transactionFee: 23, transactionType: 'DEPOSITO', transactionMethod: 'PIX', transactionAmount: Math.round(json.amount * 100), transactionState: 'PENDENTE', qrCodeBase64: 'data:image/png;base64,iVBORw0KGgo=', qrcodeUrl: 'https://x', copyPaste: `00020101021226-PIX-${id}` } });
      }
      if (req.method === 'POST' && req.url === '/api/transactions/check') {
        const t = transacoes.get(String(json.transactionId));
        if (!t) return responder(404, { code: 'TRANSACTION_NOT_FOUND', message: 'não encontrada', statusCode: 404, details: null, requestId: 'r3' });
        return responder(200, { message: 'Transação encontrada com sucesso!', transaction: { transactionId: String(json.transactionId), value: t.valor, fee: 0.31, transactionState: t.estado, transactionType: 'DEPOSITO', transactionMethod: 'PIX' } });
      }
      return responder(404, { code: 'ROUTE_NOT_FOUND', message: 'rota', statusCode: 404, details: null, requestId: 'r4' });
    });
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${servidor.address().port}/api`;
  return {
    base, recebidas, transacoes,
    definir: (id, estado, valor) => { const t = transacoes.get(id); t.estado = estado; if (valor !== undefined) t.valor = valor; },
    falharCriacao: (status) => { falharCriacao = status; },
    fechar: () => servidor.close(),
  };
}

// O adaptador exige https; nos testes ele fala com o servidor falso local (http) só porque `fetchImpl` troca o destino.
function adaptador(prov, extra = {}) {
  const fetchImpl = (url, opcoes) => fetch(url.replace(BASE_PADRAO, prov.base), opcoes);
  return criarBancoMisticPay({ clientId: PK, clientSecret: SK, fetchImpl, webhookUrl: 'https://app.exemplo.com/api/checkout/webhook', ...extra });
}

async function ambiente() {
  const prov = await provedorFalso();
  const plataforma = abrirBanco(':memory:', MIGRACOES.plataforma);
  const banco = adaptador(prov);
  const enviados = [];
  const relogio = { agora: new Date('2026-12-01T15:00:00Z') };
  const app = await subir(() => relogio.agora, { plataforma, banco, email: { enviar: async (m) => { enviados.push(m); } } });
  const plano = criarPlano(plataforma, PLANO, relogio.agora);
  let cookie;
  const chamar = async (m, c, corpo) => {
    const sessao = m === 'POST' && c === '/api/checkout' ? { Origin: ORIGEM, Cookie: (cookie ??= await app.cookieDe('comprador-sessao@loja.com')) } : {}; // criar pedido exige sessão
    const r = await fetch(`${app.base}${c}`, { method: m, headers: { 'Content-Type': 'application/json', ...sessao }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await r.text();
    let j; try { j = JSON.parse(texto); } catch { j = texto; }
    return { status: r.status, corpo: j, texto };
  };
  const comprar = (extra = {}) => chamar('POST', '/api/checkout', { planoId: plano.id, nome: 'Marina Costa', email: 'marina@loja.com', whatsapp: '11912345678', cpf: '529.982.247-25', ...extra });
  const avancar = (ms) => { relogio.agora = new Date(relogio.agora.getTime() + ms); };
  return { prov, plataforma, app, plano, chamar, comprar, avancar, enviados, fechar: () => { app.fechar(); prov.fechar(); } };
}

test('CPF: só aceita CPF com dígitos verificadores corretos; formatação é removida', () => {
  assert.equal(cpfValido('529.982.247-25'), CPF);
  assert.equal(cpfValido(CPF), CPF);
  for (const x of ['52998224724', '11111111111', '123', '', null, 'abc.def.ghi-jk']) assert.equal(cpfValido(x), null, String(x));
});

test('cobrança: POST /transactions/create com Basic base64(pk:sk), os parâmetros documentados e o valor DO PLANO', async () => {
  const a = await ambiente();
  try {
    const r = await a.comprar({});
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const cri = a.prov.recebidas.find((x) => x.caminho === '/api/transactions/create');
    assert.equal(cri.metodo, 'POST');
    assert.equal(cri.autorizacao, `Basic ${Buffer.from(`${PK}:${SK}`).toString('base64')}`);
    assert.equal(cri.tipo, 'application/json');
    assert.equal(cri.corpo.amount, 39.99, 'valor em reais, vindo do plano');
    assert.equal(cri.corpo.payerName, 'Marina Costa');
    assert.equal(cri.corpo.payerDocument, CPF, 'CPF sem formatação');
    assert.equal(cri.corpo.description, 'Assinatura do plano Plus');
    assert.match(cri.corpo.transactionId, /^lm7-[0-9a-f]{18}$/);
    assert.equal(cri.corpo.projectWebhook, 'https://app.exemplo.com/api/checkout/webhook');
    assert.deepEqual(Object.keys(cri.corpo).sort(), ['amount', 'description', 'payerDocument', 'payerName', 'projectWebhook', 'transactionId']);
    // resposta ao comprador: Pix copia e cola e QR Code; nenhuma credencial
    assert.match(r.corpo.pix.copiaECola, /^00020101021226-PIX-/);
    assert.equal(r.corpo.pix.qrCodeBase64, 'data:image/png;base64,iVBORw0KGgo=');
    assert.equal(r.corpo.pix.valorCentavos, 3999);
    assert.ok(!r.texto.includes(SK) && !r.texto.includes(PK), 'credencial nunca vai ao navegador');
    // histórico: pedido com plano, valor, cliente, data, status e o id da MisticPay; o CPF NÃO é guardado
    const ped = a.plataforma.prepare('SELECT * FROM pedidos_checkout').get();
    assert.deepEqual([ped.plano_id, ped.plano_nome, ped.preco_centavos, ped.nome, ped.email, ped.estado, ped.estado_provedor, ped.id_externo], [a.plano.id, 'Plus', 3999, 'Marina Costa', 'marina@loja.com', 'AGUARDANDO', 'PENDENTE', '31484481']);
    assert.ok(!JSON.stringify(ped).includes(CPF), 'CPF não fica no banco');
    assert.ok(a.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'pedido_criado'").get());
  } finally { a.fechar(); }
});

test('validação: CPF obrigatório e válido; preço do navegador é recusado; nada é cobrado em caso de erro', async () => {
  const a = await ambiente();
  try {
    for (const [extra, msg] of [[{ cpf: '' }, /CPF/], [{ cpf: '12345678900' }, /CPF/], [{ precoCentavos: 1 }, /não aceito/], [{ amount: 0.01 }, /não aceito/], [{ nome: 'x' }, /nome/], [{ email: 'sem-arroba' }, /e-mail/], [{ planoId: 999 }, /disponível/], [{ chave: 'curta' }, /Identificador/]]) {
      const r = await a.comprar(extra);
      assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(extra));
      assert.match(r.corpo.erro, msg, JSON.stringify(extra));
    }
    assert.equal(a.prov.recebidas.length, 0, 'nenhuma chamada ao provedor com dados inválidos');
    assert.equal(a.plataforma.prepare('SELECT COUNT(*) n FROM pedidos_checkout').get().n, 0);
  } finally { a.fechar(); }
});

test('cobrança gerada NÃO é pagamento: só a consulta autenticada com COMPLETO confirma e ativa (uma vez só)', async () => {
  const a = await ambiente();
  try {
    const r = await a.comprar({});
    const token = r.corpo.pedido;
    const id = a.plataforma.prepare('SELECT id_externo FROM pedidos_checkout').get().id_externo;
    // pendente: continua aguardando
    assert.equal((await a.chamar('GET', `/api/checkout/pedido/${token}`)).corpo.estado, 'AGUARDANDO');
    const consultas = () => a.prov.recebidas.filter((x) => x.caminho === '/api/transactions/check').length;
    assert.equal(consultas(), 1);
    // webhook FORJADO dizendo "COMPLETO": o servidor consulta a MisticPay, que diz PENDENTE -> nada é pago
    assert.equal((await a.chamar('POST', '/api/checkout/webhook', { transactionId: id, status: 'COMPLETO', value: 39.99 })).status, 200);
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_checkout').get().estado, 'AGUARDANDO');
    assert.equal(consultas(), 2, 'o webhook dispara uma consulta');
    // consultas seguidas pela tela são limitadas (no máximo a cada 5 s por pedido)
    await a.chamar('GET', `/api/checkout/pedido/${token}`);
    assert.equal(consultas(), 2);
    // a MisticPay confirma: a próxima consulta paga, cria o convite e manda o e-mail
    a.prov.definir(id, 'COMPLETO');
    a.avancar(6000);
    assert.equal((await a.chamar('GET', `/api/checkout/pedido/${token}`)).corpo.estado, 'PAGO');
    const ped = a.plataforma.prepare('SELECT * FROM pedidos_checkout').get();
    assert.deepEqual([ped.estado, ped.valor_pago_centavos, ped.estado_provedor], ['PAGO', 3999, 'COMPLETO']);
    assert.ok(ped.convite_id);
    await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(a.enviados.length, 1, 'um e-mail de ativação');
    // webhook repetido e novas consultas: nenhuma segunda ativação
    await a.chamar('POST', '/api/checkout/webhook', { transactionId: id });
    a.avancar(6000);
    await a.chamar('GET', `/api/checkout/pedido/${token}`);
    assert.equal(a.plataforma.prepare('SELECT COUNT(*) n FROM convites_ativacao').get().n, 1);
    assert.equal(a.plataforma.prepare('SELECT COUNT(*) n FROM eventos_pagamento').get().n, 1);
    // webhook de transação desconhecida: ignorado sem consultar nada
    const antes = consultas();
    assert.equal((await a.chamar('POST', '/api/checkout/webhook', { transactionId: 'nao-existe-123' })).status, 200);
    assert.equal((await a.chamar('POST', '/api/checkout/webhook', { qualquer: 'coisa' })).status, 200);
    assert.equal(consultas(), antes);
  } finally { a.fechar(); }
});

test('valor confirmado diferente do plano vai para revisão manual (não ativa)', async () => {
  const a = await ambiente();
  try {
    const r = await a.comprar({});
    const id = a.plataforma.prepare('SELECT id_externo FROM pedidos_checkout').get().id_externo;
    a.prov.definir(id, 'COMPLETO', 1.00);
    assert.equal((await a.chamar('GET', `/api/checkout/pedido/${r.corpo.pedido}`)).corpo.estado, 'EM_ANALISE');
    assert.equal(a.plataforma.prepare('SELECT COUNT(*) n FROM convites_ativacao').get().n, 0);
  } finally { a.fechar(); }
});

test('pagamento recusado pelo provedor (FALHA/CANCELADO) aparece como RECUSADO, sem ativar', async () => {
  const a = await ambiente();
  try {
    const r = await a.comprar({});
    const id = a.plataforma.prepare('SELECT id_externo FROM pedidos_checkout').get().id_externo;
    a.prov.definir(id, 'FALHA');
    assert.equal((await a.chamar('GET', `/api/checkout/pedido/${r.corpo.pedido}`)).corpo.estado, 'RECUSADO');
    assert.equal(a.plataforma.prepare('SELECT estado FROM pedidos_checkout').get().estado, 'AGUARDANDO');
    assert.equal(a.plataforma.prepare('SELECT COUNT(*) n FROM convites_ativacao').get().n, 0);
  } finally { a.fechar(); }
});

test('sem cobrança duplicada: a mesma chave reenviada (inclusive ao mesmo tempo) gera UMA cobrança', async () => {
  const a = await ambiente();
  try {
    const chave = 'a'.repeat(32);
    const [x, y] = await Promise.all([a.comprar({ chave }), a.comprar({ chave })]);
    assert.deepEqual([x.status, y.status].sort(), [201, 409]);
    assert.equal((await a.comprar({ chave })).status, 409, 'reenviar depois também não cobra de novo');
    assert.equal(a.prov.recebidas.filter((r) => r.caminho === '/api/transactions/create').length, 1);
    assert.equal(a.plataforma.prepare('SELECT COUNT(*) n FROM pedidos_checkout').get().n, 1);
  } finally { a.fechar(); }
});

test('falha da API: resposta neutra (502), nada gravado, nenhuma credencial na mensagem', async () => {
  const a = await ambiente();
  try {
    a.prov.falharCriacao(500);
    const r = await a.comprar({});
    assert.equal(r.status, 502);
    assert.match(r.corpo.erro, /provedor de pagamento/);
    assert.ok(!r.texto.includes(SK) && !r.texto.includes('INTERNAL_ERROR'));
    assert.equal(a.plataforma.prepare('SELECT COUNT(*) n FROM pedidos_checkout').get().n, 0);
  } finally { a.fechar(); }
});

test('adaptador: credencial errada, rede fora e resposta inesperada viram ErroProvedor sem vazar o segredo', async () => {
  const prov = await provedorFalso();
  try {
    const errado = criarBancoMisticPay({ clientId: PK, clientSecret: 'sk_errado_123456', fetchImpl: (u, o) => fetch(u.replace(BASE_PADRAO, prov.base), o) });
    await assert.rejects(errado.criarCobranca({ valorCentavos: 100, pagador: { nome: 'A B', cpf: CPF }, descricao: 'Teste x' }), (e) => e instanceof ErroProvedor && e.codigo === 'INVALID_API_CREDENTIAL' && !e.message.includes('sk_'));
    const semRede = criarBancoMisticPay({ clientId: PK, clientSecret: SK, fetchImpl: () => Promise.reject(new TypeError('falhou')) });
    await assert.rejects(semRede.consultar('1'), (e) => e instanceof ErroProvedor && e.codigo === 'REDE');
    const lixo = criarBancoMisticPay({ clientId: PK, clientSecret: SK, fetchImpl: async () => new Response('{"data":{}}', { status: 200 }) });
    await assert.rejects(lixo.criarCobranca({ valorCentavos: 100, pagador: { nome: 'A B', cpf: CPF }, descricao: 'Teste x' }), (e) => e instanceof ErroProvedor && e.codigo === 'RESPOSTA_INESPERADA');
    assert.throws(() => criarBancoMisticPay({ clientId: PK, clientSecret: '' }), /MISTICPAY_CLIENT_SECRET/);
    assert.throws(() => criarBancoMisticPay({ clientId: PK, clientSecret: SK, base: 'http://inseguro.com/api' }), /https/);
    assert.throws(() => criarBancoMisticPay({ clientId: PK, clientSecret: SK, webhookUrl: 'http://x.com' }), /https/);
  } finally { prov.fechar(); }
});

test('isolamento: o processo do Super ADM recusa subir com as credenciais da MisticPay', () => {
  assert.throws(() => verificarAmbiente('adm', { MISTICPAY_CLIENT_SECRET: 'x' }), /MISTICPAY_CLIENT_SECRET/);
  assert.doesNotThrow(() => verificarAmbiente('app', { MISTICPAY_CLIENT_ID: 'x', MISTICPAY_CLIENT_SECRET: 'y' }));
});
