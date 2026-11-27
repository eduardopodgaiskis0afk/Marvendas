import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { gerarCobrancasDevidas } from './services/cobranca-ciclo.js';

// O5: Pix em dois modos. Manual = chave Pix na mensagem + o admin marca como paga. Automático = link /p/:token; na página o cliente
// gera o Pix NA HORA no banco da empresa (adaptador). Sem adaptador a página diz que não está configurado (nada simulado).
// O "banco" abaixo é FALSO e existe só neste teste: confere o contrato (idempotência, txid, evento autenticado).
const clock = { agora: new Date('2026-12-05T15:00:00Z') };
const relogio = () => clock.agora;
const APP = 'https://app.exemplo.com.br';

function bancoFalso() {
  const pedidos = [];
  const porChave = new Map();
  const cfg = { falharUmaVez: false };
  return {
    pedidos, cfg,
    async criarPix({ valorCentavos, idempotencia, expiraEmSegundos }) {
      pedidos.push({ valorCentavos, idempotencia });
      if (cfg.falharUmaVez) { cfg.falharUmaVez = false; throw new Error('timeout'); }
      if (!porChave.has(idempotencia)) porChave.set(idempotencia, { txid: `TX${porChave.size + 1}`, copiaECola: `00020126PIX${porChave.size + 1}FAKE`, expiraEm: new Date(relogio().getTime() + expiraEmSegundos * 1000).toISOString() });
      return porChave.get(idempotencia);
    },
    async lerEvento({ cabecalhos, corpoBruto }) {
      if (cabecalhos['x-assinatura-teste'] !== 'ok') return null;
      const e = JSON.parse(corpoBruto.toString('utf8'));
      return { txid: e.txid, valorCentavos: e.valor, pagoEm: e.pagoEm };
    },
  };
}

async function cenario({ modo = 'AUTOMATICO', banco = null } = {}) {
  clock.agora = new Date('2026-12-05T15:00:00Z');
  const s = await subir(relogio, { appUrl: APP, bancoEmpresa: banco });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = s.db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 98888-7777', chavePix: 'alfa@pix.com', metodoPagamento: modo });
  const yoga = await novoProduto(admin, { nome: 'Yoga', valorCentavos: 10000, diasValidade: 30 });
  const cli = await criarCliente(admin, yoga, { nome: 'Cláudia Ramos Souza', whatsapp: '(11) 97777-6666' });
  const k = (await admin('POST', `/api/clientes/${cli.id}/contratacoes`, { nomeServico: 'Musculação', valorCentavos: 12000, inicio: '2026-12-01', primeiroVencimento: '2026-12-07', modalidade: 'DATA_FIXA_MENSAL', validadeDias: 30 })).corpo;
  gerarCobrancasDevidas(s.db, clock.agora, dono);
  const cob = s.db.prepare("SELECT * FROM cobrancas WHERE contratacao_id = ? AND estado = 'PENDENTE'").get(k.id);
  assert.ok(cob, 'cobrança pendente gerada');
  const previa = async () => (await admin('POST', `/api/clientes/${cli.id}/mensagens/previa`, { contratacaoId: k.id, finalidade: 'cobranca_manual' })).corpo;
  const token = (texto) => /\/p\/([A-Za-z0-9_-]{43})/.exec(texto)?.[1];
  const publico = (metodo, caminho, corpo, cab = {}) => fetch(`${s.base}${caminho}`, { method: metodo, headers: { 'Content-Type': 'application/json', ...cab }, body: corpo === undefined ? undefined : JSON.stringify(corpo) }).then(async (r) => ({ status: r.status, corpo: await r.json(), cab: Object.fromEntries(r.headers) }));
  const webhookToken = s.db.prepare('SELECT webhook_token FROM config_conta WHERE owner_id = ?').get(dono).webhook_token;
  return { s, admin, dono, cli, k, cob, previa, token, publico, webhookToken, fechar: () => s.fechar() };
}

test('O5 manual: a mensagem leva a chave Pix; a página mostra a chave; "Gerar Pix" não existe; o admin marca como paga', async () => {
  const c = await cenario({ modo: 'MANUAL' });
  try {
    const p = await c.previa();
    assert.match(p.texto, /Chave Pix: alfa@pix\.com/);
    assert.ok(!/\/p\//.test(p.texto));
    const link = (await c.admin('POST', `/api/cobrancas/${c.cob.id}/link`)).corpo.link;
    const t = c.token(link);
    const pg = await c.publico('GET', `/api/p/${t}`);
    assert.equal(pg.corpo.modo, 'MANUAL');
    assert.equal(pg.corpo.chavePix, 'alfa@pix.com');
    assert.equal((await c.publico('POST', `/api/p/${t}/pix`)).status, 409);
    const r = await c.admin('POST', `/api/cobrancas/${c.cob.id}/pagar`);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(c.s.db.prepare('SELECT estado FROM cobrancas WHERE id = ?').get(c.cob.id).estado, 'PAGA');
    assert.equal(c.s.db.prepare('SELECT proximo_vencimento FROM contratacoes WHERE id = ?').get(c.k.id).proximo_vencimento, '2027-01-07', 'serviço renovado pela regra');
    assert.equal((await c.admin('POST', `/api/cobrancas/${c.cob.id}/pagar`)).status, 409, 'não paga duas vezes');
    assert.equal((await c.publico('GET', `/api/p/${t}`)).corpo.estado, 'PAGA');
  } finally { c.fechar(); }
});

test('O5 automático SEM banco configurado: a mensagem leva o link (sempre o mesmo); a página diz a verdade; nada é gerado', async () => {
  const c = await cenario({ modo: 'AUTOMATICO', banco: null });
  try {
    const p1 = await c.previa();
    const p2 = await c.previa();
    const t = c.token(p1.texto);
    assert.ok(t, p1.texto);
    assert.ok(p1.texto.includes(`${APP}/p/${t}`));
    assert.equal(c.token(p2.texto), t, 'o mesmo link para a mesma cobrança');
    const linha = c.s.db.prepare('SELECT link_hash, link_cifrado FROM cobrancas WHERE id = ?').get(c.cob.id);
    assert.ok(linha.link_hash && !JSON.stringify(linha).includes(t), 'o token só existe em hash e cifrado');

    const pg = await c.publico('GET', `/api/p/${t}`);
    assert.equal(pg.status, 200);
    assert.deepEqual([pg.corpo.empresa, pg.corpo.cliente, pg.corpo.servico, pg.corpo.valorCentavos, pg.corpo.vencimento, pg.corpo.estado, pg.corpo.modo, pg.corpo.automaticoConfigurado, pg.corpo.pix, pg.corpo.chavePix],
      ['Academia Alfa', 'Cláudia', 'Musculação', 12000, '2026-12-07', 'PENDENTE', 'AUTOMATICO', false, null, null]);
    assert.ok(!JSON.stringify(pg.corpo).includes('Souza') && !JSON.stringify(pg.corpo).includes('97777'), 'nem nome completo nem contato');
    assert.equal(pg.cab['x-robots-tag'], 'noindex, nofollow');
    const g = await c.publico('POST', `/api/p/${t}/pix`);
    assert.equal(g.status, 503);
    assert.equal(g.corpo.codigo, 'NAO_CONFIGURADO');
    assert.equal(c.s.db.prepare('SELECT COUNT(*) AS n FROM pix_gerados').get().n, 0);
    assert.equal((await c.publico('GET', `/api/p/${'A'.repeat(43)}`)).status, 404);
    assert.equal((await c.publico('POST', `/api/webhooks/pagamento/${c.webhookToken}`, {})).status, 503, 'webhook sem banco: nada processado');
  } finally { c.fechar(); }
});

test('O5 automático COM banco: gera o Pix na hora, reaproveita o válido, não duplica em dois cliques e repete a MESMA chave após falha', async () => {
  const banco = bancoFalso();
  const c = await cenario({ banco });
  try {
    const t = c.token((await c.previa()).texto);
    banco.cfg.falharUmaVez = true;
    const f = await c.publico('POST', `/api/p/${t}/pix`);
    assert.equal(f.status, 502);
    const [a, b] = await Promise.all([c.publico('POST', `/api/p/${t}/pix`), c.publico('POST', `/api/p/${t}/pix`)]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.deepEqual(a.corpo.pix, b.corpo.pix);
    assert.equal(a.corpo.pix.valorCentavos, 12000, 'valor exato da cobrança');
    assert.equal(new Set(banco.pedidos.map((x) => x.idempotencia)).size, 1, 'a tentativa que falhou e as seguintes usam a MESMA chave de idempotência');
    assert.equal(c.s.db.prepare('SELECT COUNT(*) AS n FROM pix_gerados').get().n, 1);
    const pg = await c.publico('GET', `/api/p/${t}`);
    assert.equal(pg.corpo.pix.copiaECola, a.corpo.pix.copiaECola, 'a página mostra o Pix vigente');
    const chamadas = banco.pedidos.length;
    assert.deepEqual((await c.publico('POST', `/api/p/${t}/pix`)).corpo.pix, a.corpo.pix);
    assert.equal(banco.pedidos.length, chamadas, 'Pix ainda válido: reaproveitado SEM chamar o banco de novo');
    assert.equal((await c.admin('GET', '/api/config')).corpo.pagamento.automaticoDisponivel, true);

    // expirou: o próximo clique gera outro Pix (outra chave)
    clock.agora = new Date(clock.agora.getTime() + 31 * 60 * 1000);
    const n = await c.publico('POST', `/api/p/${t}/pix`);
    assert.notEqual(n.corpo.pix.copiaECola, a.corpo.pix.copiaECola);
    assert.deepEqual(c.s.db.prepare('SELECT estado FROM pix_gerados ORDER BY id').all().map((x) => x.estado), ['EXPIRADO', 'ATIVO']);
  } finally { c.fechar(); }
});

test('O5 webhook: só evento autenticado; baixa UMA vez; renova o serviço; valor diferente vai para revisão manual', async () => {
  const banco = bancoFalso();
  const c = await cenario({ banco });
  try {
    const t = c.token((await c.previa()).texto);
    const pix = (await c.publico('POST', `/api/p/${t}/pix`)).corpo.pix;
    const txid = c.s.db.prepare('SELECT txid FROM pix_gerados').get().txid;
    const evento = (valor, cab = { 'x-assinatura-teste': 'ok' }, tk = c.webhookToken) => c.publico('POST', `/api/webhooks/pagamento/${tk}`, { txid, valor, pagoEm: '2026-12-05T15:10:00Z' }, cab);
    assert.ok(pix);
    assert.equal((await evento(12000, {})).status, 401, 'sem autenticação do banco');
    assert.equal((await evento(12000, undefined, 'f'.repeat(32))).status, 404, 'token de outra empresa/inexistente');
    const r = await evento(12000);
    assert.deepEqual([r.status, r.corpo.tratado], [200, 'PAGA']);
    const cob = c.s.db.prepare('SELECT estado, provider_txid FROM cobrancas WHERE id = ?').get(c.cob.id);
    assert.deepEqual([cob.estado, cob.provider_txid], ['PAGA', txid]);
    assert.equal(c.s.db.prepare('SELECT proximo_vencimento FROM contratacoes WHERE id = ?').get(c.k.id).proximo_vencimento, '2027-01-07');
    assert.equal((await evento(12000)).corpo.tratado, 'REPETIDO', 'o banco reenviou: nada muda');
    assert.equal(c.s.db.prepare("SELECT COUNT(*) AS n FROM cobrancas WHERE contratacao_id = ? AND estado = 'PAGA'").get(c.k.id).n, 1);
    assert.equal((await c.publico('GET', `/api/p/${t}`)).corpo.estado, 'PAGA');
  } finally { c.fechar(); }

  const d = await cenario({ banco: bancoFalso() });
  try {
    const t = d.token((await d.previa()).texto);
    await d.publico('POST', `/api/p/${t}/pix`);
    const txid = d.s.db.prepare('SELECT txid FROM pix_gerados').get().txid;
    const r = await d.publico('POST', `/api/webhooks/pagamento/${d.webhookToken}`, { txid, valor: 5000, pagoEm: '2026-12-05T15:10:00Z' }, { 'x-assinatura-teste': 'ok' });
    assert.equal(r.corpo.tratado, 'PAGAMENTO_DIVERGENTE');
    assert.equal(d.s.db.prepare('SELECT estado FROM cobrancas WHERE id = ?').get(d.cob.id).estado, 'REVISAO_MANUAL');
    assert.equal(d.s.db.prepare('SELECT proximo_vencimento FROM contratacoes WHERE id = ?').get(d.k.id).proximo_vencimento, '2026-12-07', 'nada renovado sozinho');
    assert.ok(d.s.db.prepare("SELECT 1 FROM notificacoes_painel WHERE tipo = 'PAGAMENTO_DIVERGENTE'").get(), 'o admin é avisado');
  } finally { d.fechar(); }
});

test('O5 cobranças: link e "marcar como paga" só para quem pode; cobrança de outra conta não existe', async () => {
  const c = await cenario({ modo: 'MANUAL' });
  try {
    const outra = await c.s.novoUsuario('bia@b.com');
    assert.equal((await outra('POST', `/api/cobrancas/${c.cob.id}/link`)).status, 404);
    assert.equal((await outra('POST', `/api/cobrancas/${c.cob.id}/pagar`)).status, 404);
    assert.equal(c.s.db.prepare('SELECT estado FROM cobrancas WHERE id = ?').get(c.cob.id).estado, 'PENDENTE');
    const l1 = (await c.admin('POST', `/api/cobrancas/${c.cob.id}/link`)).corpo.link;
    const l2 = (await c.admin('POST', `/api/cobrancas/${c.cob.id}/link`)).corpo.link;
    assert.equal(l1, l2);
    assert.ok(l1.startsWith(`${APP}/p/`));
  } finally { c.fechar(); }
});
