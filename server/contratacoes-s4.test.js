import test from 'node:test';
import assert from 'node:assert/strict';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { gerarCobrancasDevidas } from './services/cobranca-ciclo.js';

// S4: alterar com escopo (só a próxima × também as futuras), suspender, reativar, cancelar. Compare-and-swap por versão,
// cobrança pendente atualizada ou substituída SEM duplicar, cobrança PAGA intocável, tudo com histórico.
const clock = { agora: new Date('2026-12-08T15:00:00Z') }; // 08/12/2026, 12:00 em SP (depois do primeiro aviso de 07/12)
const relogio = () => clock.agora;
const CLAUDIA = { nomeServico: 'Yoga', valorCentavos: 10000, inicio: '2026-12-01', primeiroVencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', validadeDias: 30 };

async function cenario() {
  clock.agora = new Date('2026-12-08T15:00:00Z');
  const s = await subir(relogio);
  const admin = await s.novoUsuario('ana@b.com');
  const dono = s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('ana@b.com').id;
  const yoga = await novoProduto(admin, { nome: 'Yoga', valorCentavos: 10000, diasValidade: 30 });
  const cliente = await criarCliente(admin, yoga, { nome: 'Cláudia' });
  const k = (await admin('POST', `/api/clientes/${cliente.id}/contratacoes`, CLAUDIA)).corpo;
  return { s, admin, dono, yoga, cliente, k };
}
const gerar = (s) => gerarCobrancasDevidas(s.db, clock.agora);
const cobs = (s, kid) => s.db.prepare('SELECT * FROM cobrancas WHERE contratacao_id = ? ORDER BY id').all(kid);
const viva = (s, kid) => cobs(s, kid).filter((c) => ['PENDENTE', 'PAGA', 'REVISAO_MANUAL'].includes(c.estado));
const patch = (u, id, corpo) => u('PATCH', `/api/contratacoes/${id}`, corpo);
const acao = (u, id, nome, corpo) => u('POST', `/api/contratacoes/${id}/${nome}`, corpo);
const hist = (s, kid) => s.db.prepare('SELECT * FROM contratacao_historico WHERE contratacao_id = ? ORDER BY id').all(kid);

// ---------- gerador de cobranças do ciclo ----------
test('gerar: a cobrança nasce na data do primeiro aviso, uma por ciclo, só de serviço ATIVO e MANUAL', async () => {
  const { s, admin, k, cliente } = await cenario();
  try {
    clock.agora = new Date('2026-12-06T15:00:00Z');                       // 06/12: ainda não é a data (07/12)
    assert.deepEqual(gerar(s), { criadas: 0 });
    clock.agora = new Date('2026-12-07T15:00:00Z');                       // 07/12 = 10/12 − 3 dias
    assert.deepEqual(gerar(s), { criadas: 1 });
    assert.deepEqual(gerar(s), { criadas: 0 }, 'idempotente');
    const [c] = cobs(s, k.id);
    assert.deepEqual([c.estado, c.valor_centavos, c.vencimento_ref, c.ciclo, c.periodo_inicio, c.periodo_fim, c.cliente_id, c.provider_txid], ['PENDENTE', 10000, '2026-12-10', 1, '2026-12-01', '2026-12-31', cliente.id, null]);

    // espelho do cadastro (legado), suspensa e cancelada: não geram
    const susp = (await admin('POST', `/api/clientes/${cliente.id}/contratacoes`, { ...CLAUDIA, nomeServico: 'Susp' })).corpo;
    s.db.prepare("UPDATE contratacoes SET status = 'SUSPENSA' WHERE id = ?").run(susp.id);
    const canc = (await admin('POST', `/api/clientes/${cliente.id}/contratacoes`, { ...CLAUDIA, nomeServico: 'Canc' })).corpo;
    s.db.prepare("UPDATE contratacoes SET status = 'CANCELADA' WHERE id = ?").run(canc.id);
    const agend = (await admin('POST', `/api/clientes/${cliente.id}/contratacoes`, { ...CLAUDIA, nomeServico: 'Agend', inicio: '2026-12-09' })).corpo;
    assert.equal(agend.status, 'AGENDADA');
    assert.deepEqual(gerar(s), { criadas: 0 });
    clock.agora = new Date('2027-01-05T15:00:00Z'); // o espelho (vence 31/12) já estaria na data de gerar, mas não é gerado aqui
    gerar(s);
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM cobrancas WHERE contratacao_id IN (SELECT id FROM contratacoes WHERE origem = 'CLIENTE_LEGADO')").get().n, 0);
  } finally { s.fechar(); }
});

test('gerar: valor do primeiro ciclo proporcional; ajuste "só a próxima" é consumido uma vez', async () => {
  const { s, admin, cliente } = await cenario();
  try {
    const prop = (await admin('POST', `/api/clientes/${cliente.id}/contratacoes`, { ...CLAUDIA, nomeServico: 'Prop', periodoInicial: 'PROPORCIONAL' })).corpo;
    clock.agora = new Date('2026-12-08T15:00:00Z');
    gerar(s);
    assert.equal(cobs(s, prop.id)[0].valor_centavos, 2903);
    // segundo ciclo: valor cheio
    s.db.prepare("UPDATE cobrancas SET estado = 'PAGA', pago_em = '2026-12-09 10:00:00' WHERE contratacao_id = ?").run(prop.id);
    s.db.prepare("UPDATE contratacoes SET proximo_vencimento = '2027-01-10' WHERE id = ?").run(prop.id);
    clock.agora = new Date('2027-01-08T15:00:00Z');
    gerar(s);
    const c2 = cobs(s, prop.id)[1];
    assert.deepEqual([c2.valor_centavos, c2.ciclo, c2.vencimento_ref], [10000, 2, '2027-01-10']);
  } finally { s.fechar(); }
});

// ---------- alterar com escopo ----------
test('FUTURAS: muda o serviço e a cobrança pendente (no lugar, sem txid); histórico com escopo; PAGA intocada', async () => {
  const { s, admin, k } = await cenario();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    const antiga = s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado, pago_em) VALUES (?, ?, ?, 9000, '2026-11-10', 'PAGA', '2026-11-09 10:00:00')")
      .run(k.id && s.db.prepare('SELECT owner_id FROM contratacoes WHERE id = ?').get(k.id).owner_id, k.clienteId, k.id).lastInsertRowid;
    const pend = viva(s, k.id).find((c) => c.estado === 'PENDENTE');

    const r = await patch(admin, k.id, { versao: k.versao, escopo: 'FUTURAS', valorCentavos: 12000, motivo: 'reajuste anual' });
    assert.equal(r.status, 200);
    assert.deepEqual([r.corpo.contratacao.valorCentavos, r.corpo.contratacao.versao, r.corpo.cobranca.acao], [12000, k.versao + 1, 'atualizada']);
    const depois = viva(s, k.id).find((c) => c.estado === 'PENDENTE');
    assert.deepEqual([depois.id, depois.valor_centavos], [pend.id, 12000], 'mesma cobrança, novo valor');
    assert.equal(s.db.prepare('SELECT valor_centavos, estado FROM cobrancas WHERE id = ?').get(antiga).valor_centavos, 9000, 'a cobrança PAGA do passado não muda');
    const h = hist(s, k.id).filter((x) => x.campo === 'valor_centavos');
    assert.deepEqual([h[0].antes, h[0].depois, h[0].escopo, h[0].motivo, h[0].acao], ['10000', '12000', 'FUTURAS', 'reajuste anual', 'ALTERADA']);
    assert.ok(hist(s, k.id).some((x) => x.campo?.startsWith('cobranca:') && x.campo.endsWith('valor_centavos')));
  } finally { s.fechar(); }
});

test('PROXIMA: só a próxima cobrança muda; a regra do serviço e as cobranças seguintes continuam como eram', async () => {
  const { s, admin, k } = await cenario();
  try {
    // antes de gerar: fica guardado como ajuste único
    const r = await patch(admin, k.id, { versao: k.versao, escopo: 'PROXIMA', valorCentavos: 7000 });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.contratacao.valorCentavos, 10000, 'o valor do serviço não muda');
    assert.equal(r.corpo.cobranca.acao, 'nenhuma');
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    assert.equal(cobs(s, k.id)[0].valor_centavos, 7000);
    s.db.prepare("UPDATE cobrancas SET estado = 'PAGA', pago_em = '2026-12-09 10:00:00' WHERE contratacao_id = ?").run(k.id);
    s.db.prepare("UPDATE contratacoes SET proximo_vencimento = '2027-01-10' WHERE id = ?").run(k.id);
    clock.agora = new Date('2027-01-07T15:00:00Z'); gerar(s);
    assert.equal(cobs(s, k.id)[1].valor_centavos, 10000, 'o ciclo seguinte volta ao valor normal');
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM contratacao_ajustes WHERE aplicado_em IS NOT NULL').get().n, 1);
  } finally { s.fechar(); }
});

test('PROXIMA com cobrança já gerada: atualiza só ela; novo PROXIMA antes de gerar substitui o anterior', async () => {
  const { s, admin, k } = await cenario();
  try {
    await patch(admin, k.id, { versao: k.versao, escopo: 'PROXIMA', valorCentavos: 7000 });
    const k2 = (await admin('GET', `/api/contratacoes/${k.id}`)).corpo;
    await patch(admin, k.id, { versao: k2.versao, escopo: 'PROXIMA', valorCentavos: 6000 });
    assert.equal(s.db.prepare("SELECT COUNT(*) n FROM contratacao_ajustes WHERE aplicado_em IS NULL AND descartado_em IS NULL").get().n, 1, 'um ajuste aberto por serviço');
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    assert.equal(cobs(s, k.id)[0].valor_centavos, 6000);
    const k3 = (await admin('GET', `/api/contratacoes/${k.id}`)).corpo;
    const r = await patch(admin, k.id, { versao: k3.versao, escopo: 'PROXIMA', valorCentavos: 5000 });
    assert.equal(r.corpo.cobranca.acao, 'atualizada');
    assert.equal(cobs(s, k.id)[0].valor_centavos, 5000);
    assert.equal(r.corpo.contratacao.valorCentavos, 10000);
    // uma mudança FUTURAS posterior descarta o ajuste que ainda estivesse aberto
    const k4 = (await admin('GET', `/api/contratacoes/${k.id}`)).corpo;
    await patch(admin, k.id, { versao: k4.versao, escopo: 'FUTURAS', valorCentavos: 11000 });
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM contratacao_ajustes WHERE aplicado_em IS NULL AND descartado_em IS NULL').get().n, 0);
  } finally { s.fechar(); }
});

test('próximo vencimento: FUTURAS passa a ser o novo dia fixo; PROXIMA só move esta cobrança (volta ao calendário depois)', async () => {
  const { s, admin, k } = await cenario();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    const r1 = await patch(admin, k.id, { versao: k.versao, escopo: 'PROXIMA', proximoVencimento: '2026-12-15' });
    assert.deepEqual([r1.corpo.contratacao.proximoVencimento, r1.corpo.contratacao.diaFixo, r1.corpo.cobranca.acao], ['2026-12-15', 10, 'atualizada']);
    assert.equal(viva(s, k.id)[0].vencimento_ref, '2026-12-15');
    const r2 = await patch(admin, k.id, { versao: r1.corpo.contratacao.versao, escopo: 'FUTURAS', proximoVencimento: '2026-12-20' });
    assert.deepEqual([r2.corpo.contratacao.proximoVencimento, r2.corpo.contratacao.diaFixo], ['2026-12-20', 20], 'o novo dia vale daqui para frente');
    assert.equal(viva(s, k.id).length, 1, 'continua uma só cobrança viva');
    assert.equal(viva(s, k.id)[0].vencimento_ref, '2026-12-20');
    // sem cobrança gerada ainda (serviço novo): só muda a data
    const outra = (await admin('POST', `/api/clientes/${k.clienteId}/contratacoes`, { ...CLAUDIA, nomeServico: 'Outra', primeiroVencimento: '2027-02-10' })).corpo;
    const r3 = await patch(admin, outra.id, { versao: outra.versao, escopo: 'FUTURAS', proximoVencimento: '2027-02-12' });
    assert.equal(r3.corpo.cobranca.acao, 'nenhuma');
  } finally { s.fechar(); }
});

test('cobrança com tentativa de pagamento (txid) é SUBSTITUÍDA: a antiga é cancelada, nasce uma nova, nunca duas vivas', async () => {
  const { s, admin, k } = await cenario();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    const velha = cobs(s, k.id)[0];
    s.db.prepare("UPDATE cobrancas SET provider_txid = 'TX123' WHERE id = ?").run(velha.id);
    const r = await patch(admin, k.id, { versao: k.versao, escopo: 'FUTURAS', valorCentavos: 12000 });
    assert.equal(r.corpo.cobranca.acao, 'substituida');
    const todas = cobs(s, k.id);
    assert.equal(todas.length, 2);
    const [a, b] = todas;
    assert.deepEqual([a.estado, a.cancelada_motivo, a.substituida_por, a.provider_txid], ['CANCELADA', 'SUBSTITUIDA', b.id, 'TX123']);
    assert.deepEqual([b.estado, b.valor_centavos, b.vencimento_ref, b.provider_txid], ['PENDENTE', 12000, '2026-12-10', null]);
    assert.equal(viva(s, k.id).length, 1);
    assert.ok(hist(s, k.id).some((x) => x.acao === 'COBRANCA_SUBSTITUIDA' && x.antes === String(a.id) && x.depois === String(b.id)));
    // mudar só o nome não mexe na cobrança
    const r2 = await patch(admin, k.id, { versao: r.corpo.contratacao.versao, escopo: 'FUTURAS', nomeServico: 'Yoga Plus' });
    assert.equal(r2.corpo.cobranca.acao, 'nenhuma');
    assert.equal(cobs(s, k.id).length, 2);
    // o ajuste "só a próxima" aplicado a uma cobrança que já existe fica registrado como consumido por ela
    const r3 = await patch(admin, k.id, { versao: r2.corpo.contratacao.versao, escopo: 'PROXIMA', valorCentavos: 4000 });
    const ajuste = s.db.prepare('SELECT aplicado_em, cobranca_id FROM contratacao_ajustes WHERE contratacao_id = ? ORDER BY id DESC').get(k.id);
    assert.deepEqual([r3.corpo.cobranca.acao, ajuste.cobranca_id, typeof ajuste.aplicado_em], ['atualizada', viva(s, k.id)[0].id, 'string']);
  } finally { s.fechar(); }
});

test('cobrança em revisão manual não é mexida; mover para data já PAGA é recusado', async () => {
  const { s, admin, k } = await cenario();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    s.db.prepare("UPDATE cobrancas SET estado = 'REVISAO_MANUAL' WHERE contratacao_id = ?").run(k.id);
    const r = await patch(admin, k.id, { versao: k.versao, escopo: 'FUTURAS', valorCentavos: 12000 });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.cobranca.acao, 'em_revisao');
    assert.equal(cobs(s, k.id)[0].valor_centavos, 10000);
    s.db.prepare("UPDATE cobrancas SET estado = 'CANCELADA' WHERE contratacao_id = ?").run(k.id);
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado, pago_em) SELECT owner_id, cliente_id, id, 10000, '2026-12-25', 'PAGA', '2026-12-09 10:00:00' FROM contratacoes WHERE id = ?").run(k.id);
    const colide = await patch(admin, k.id, { versao: r.corpo.contratacao.versao, escopo: 'FUTURAS', proximoVencimento: '2026-12-25' });
    assert.equal(colide.status, 409);
    assert.match(colide.corpo.erro, /paga ou em andamento/i);
  } finally { s.fechar(); }
});

test('versão: obsoleta = 409 com o estado atual; duas alterações simultâneas = uma vence; faltando = 400', async () => {
  const { s, admin, k } = await cenario();
  try {
    const [a, b] = await Promise.all([
      patch(admin, k.id, { versao: k.versao, escopo: 'FUTURAS', valorCentavos: 11000 }),
      patch(admin, k.id, { versao: k.versao, escopo: 'FUTURAS', valorCentavos: 13000 }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const perdedora = a.status === 409 ? a : b;
    assert.equal(perdedora.corpo.contratacao.versao, k.versao + 1, 'devolve o estado atual para a tela recarregar');
    assert.equal((await patch(admin, k.id, { escopo: 'FUTURAS', valorCentavos: 1 })).status, 400);
    assert.equal((await patch(admin, k.id, { versao: 'x', escopo: 'FUTURAS', valorCentavos: 1 })).status, 400);
    const ok = await patch(admin, k.id, { versao: k.versao + 1, escopo: 'FUTURAS', valorCentavos: 9000 });
    assert.equal(ok.status, 200);
    assert.equal(hist(s, k.id).filter((x) => x.campo === 'valor_centavos').length, 2, 'só as alterações que valeram entram no histórico');
  } finally { s.fechar(); }
});

test('escopo obrigatório; PROXIMA só aceita valor e vencimento; campos desconhecidos são ignorados', async () => {
  const { s, admin, k } = await cenario();
  try {
    for (const corpo of [{ versao: k.versao, valorCentavos: 1 }, { versao: k.versao, escopo: 'TODAS', valorCentavos: 1 }, { versao: k.versao, escopo: 'FUTURAS' }]) {
      assert.equal((await patch(admin, k.id, corpo)).status, 400, JSON.stringify(corpo));
    }
    for (const campo of [{ nomeServico: 'X' }, { validadeDias: 10 }, { modalidade: 'INTERVALO_DIAS', intervalo: 5 }, { avisos: { antes: [1] } }, { politicaAtraso: 'MANTER_CALENDARIO' }, { inicio: '2026-12-02' }]) {
      assert.equal((await patch(admin, k.id, { versao: k.versao, escopo: 'PROXIMA', ...campo })).status, 400, JSON.stringify(campo));
    }
    const r = await patch(admin, k.id, { versao: k.versao, escopo: 'FUTURAS', valorCentavos: 9000, owner_id: 999, status: 'CANCELADA', origem: 'CLIENTE_LEGADO', id: 7, clienteId: 3 });
    assert.deepEqual([r.status, r.corpo.contratacao.status, r.corpo.contratacao.origem, r.corpo.contratacao.id], [200, 'ATIVA', 'MANUAL', k.id]);
  } finally { s.fechar(); }
});

test('validação do PATCH: valores, datas, regra e avisos inválidos = 400 e nada muda', async () => {
  const { s, admin, k } = await cenario();
  try {
    const ruins = [
      { valorCentavos: -1 }, { valorCentavos: 1.5 }, { valorCentavos: 100_000_000 }, { nomeServico: '' }, { nomeServico: 'x'.repeat(81) },
      { validadeDias: 0 }, { validadeDias: 3651 }, { inicio: '2026-12-11' } /* depois do primeiro vencimento */, { inicio: 'x' },
      { proximoVencimento: '2026-11-30' } /* antes do início */, { proximoVencimento: '2026-02-30' }, { proximoVencimento: '2101-01-01' },
      { modalidade: 'QUINZENAL' }, { diaFixo: 32 }, { modalidade: 'INTERVALO_DIAS', intervalo: 0 }, { modalidade: 'PERSONALIZADA', datas: ['2026-12-01'] },
      { politicaAtraso: 'X' }, { avisos: { antes: [0] } }, { avisos: { antes: [1, 2, 3, 4, 5, 6, 7], apos: [1, 2, 3, 4, 5, 6] } },
    ];
    for (const ruim of ruins) {
      const escopo = ['valorCentavos', 'proximoVencimento'].includes(Object.keys(ruim)[0]) ? 'PROXIMA' : 'FUTURAS';
      const r = await patch(admin, k.id, { versao: k.versao, escopo: ruim.nomeServico !== undefined ? 'FUTURAS' : escopo, ...ruim });
      assert.equal(r.status, 400, JSON.stringify(ruim));
    }
    const atual = (await admin('GET', `/api/contratacoes/${k.id}`)).corpo;
    assert.equal(atual.versao, k.versao, 'nada mudou');
    assert.equal(hist(s, k.id).length, 1);
  } finally { s.fechar(); }
});

test('regra de renovação e data de início (AGENDADA → ATIVA; ATIVA não volta para o futuro)', async () => {
  const { s, admin, k, cliente } = await cenario();
  try {
    const r = await patch(admin, k.id, { versao: k.versao, escopo: 'FUTURAS', modalidade: 'INTERVALO_DIAS', intervalo: 15, validadeDias: 15, avisos: { antes: [2], noVencimento: true, apos: [] } });
    assert.equal(r.status, 200);
    const c = r.corpo.contratacao;
    assert.deepEqual([c.modalidade, c.intervalo, c.validadeDias, c.proximoVencimento], ['INTERVALO_DIAS', 15, 15, '2026-12-10'], 'a próxima data atual continua; as seguintes seguem a regra nova');
    assert.deepEqual(c.avisos, { antes: [2], noVencimento: true, apos: [] });
    assert.equal((await patch(admin, k.id, { versao: c.versao, escopo: 'FUTURAS', inicio: '2026-12-09' })).status, 409, 'já iniciado: não volta para o futuro');

    const ag = (await admin('POST', `/api/clientes/${cliente.id}/contratacoes`, { ...CLAUDIA, nomeServico: 'Futuro', inicio: '2026-12-20', primeiroVencimento: '2026-12-28' })).corpo;
    assert.equal(ag.status, 'AGENDADA');
    const adiantar = await patch(admin, ag.id, { versao: ag.versao, escopo: 'FUTURAS', inicio: '2026-12-05' });
    assert.deepEqual([adiantar.status, adiantar.corpo.contratacao.status, adiantar.corpo.contratacao.inicio], [200, 'ATIVA', '2026-12-05']);
  } finally { s.fechar(); }
});

// ---------- suspender / reativar / cancelar ----------
test('suspender: para de cobrar, cancela a pendente (motivo SUSPENSAO) e não gera mais; reativar volta a gerar uma só', async () => {
  const { s, admin, k } = await cenario();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    const r = await acao(admin, k.id, 'suspender', { versao: k.versao, motivo: 'viagem' });
    assert.equal(r.status, 200);
    assert.deepEqual([r.corpo.contratacao.status, r.corpo.contratacao.versao], ['SUSPENSA', k.versao + 1]);
    const c = cobs(s, k.id)[0];
    assert.deepEqual([c.estado, c.cancelada_motivo], ['CANCELADA', 'SUSPENSAO']);
    assert.deepEqual(gerar(s), { criadas: 0 });
    assert.equal((await acao(admin, k.id, 'suspender', { versao: r.corpo.contratacao.versao })).status, 409, 'já suspensa');

    const re = await acao(admin, k.id, 'reativar', { versao: r.corpo.contratacao.versao, proximoVencimento: '2026-12-12' });
    assert.deepEqual([re.status, re.corpo.contratacao.status, re.corpo.contratacao.proximoVencimento], [200, 'ATIVA', '2026-12-12']);
    clock.agora = new Date('2026-12-09T15:00:00Z');
    assert.deepEqual(gerar(s), { criadas: 1 });
    assert.deepEqual(gerar(s), { criadas: 0 });
    assert.equal(viva(s, k.id).length, 1, 'uma só viva depois de suspender e reativar');
    assert.deepEqual(hist(s, k.id).filter((x) => ['SUSPENSA', 'REATIVADA'].includes(x.acao)).map((x) => [x.acao, x.motivo]), [['SUSPENSA', 'viagem'], ['REATIVADA', null]]);
    assert.equal((await acao(admin, k.id, 'reativar', { versao: re.corpo.contratacao.versao })).status, 409, 'só reativa quem está suspenso');
  } finally { s.fechar(); }
});

test('reativar: sem data informada usa a maior entre o vencimento antigo e hoje; data inválida = 400', async () => {
  const { s, admin, k } = await cenario();
  try {
    const sus = await acao(admin, k.id, 'suspender', { versao: k.versao });
    assert.equal((await acao(admin, k.id, 'reativar', { versao: sus.corpo.contratacao.versao, proximoVencimento: '2026-11-01' })).status, 400, 'antes do início');
    assert.equal((await acao(admin, k.id, 'reativar', { versao: sus.corpo.contratacao.versao, proximoVencimento: 'x' })).status, 400);
    const re = await acao(admin, k.id, 'reativar', { versao: sus.corpo.contratacao.versao });
    assert.equal(re.corpo.contratacao.proximoVencimento, '2026-12-10', 'o antigo (10/12) é maior que hoje (08/12)');
    const sus2 = await acao(admin, k.id, 'suspender', { versao: re.corpo.contratacao.versao });
    clock.agora = new Date('2026-12-20T15:00:00Z');
    const re2 = await acao(admin, k.id, 'reativar', { versao: sus2.corpo.contratacao.versao });
    assert.equal(re2.corpo.contratacao.proximoVencimento, '2026-12-20', 'venceu enquanto suspenso: recomeça de hoje');
  } finally { s.fechar(); }
});

test('cancelar: definitivo; cancela as pendentes, mantém as pagas; não altera nem reativa depois', async () => {
  const { s, admin, k } = await cenario();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado, pago_em) SELECT owner_id, cliente_id, id, 10000, '2026-11-10', 'PAGA', '2026-11-09 10:00:00' FROM contratacoes WHERE id = ?").run(k.id);
    const r = await acao(admin, k.id, 'cancelar', { versao: k.versao, motivo: 'mudou de cidade' });
    assert.deepEqual([r.status, r.corpo.contratacao.status], [200, 'CANCELADA']);
    const estados = cobs(s, k.id).map((c) => [c.estado, c.cancelada_motivo]).sort();
    assert.deepEqual(estados, [['CANCELADA', 'CANCELAMENTO_SERVICO'], ['PAGA', null]]);
    assert.deepEqual(gerar(s), { criadas: 0 });
    const v = r.corpo.contratacao.versao;
    for (const [metodo, caminho, corpo] of [['PATCH', '', { versao: v, escopo: 'FUTURAS', valorCentavos: 1 }], ['POST', '/suspender', { versao: v }], ['POST', '/reativar', { versao: v }], ['POST', '/cancelar', { versao: v }]]) {
      assert.equal((await admin(metodo, `/api/contratacoes/${k.id}${caminho}`, corpo)).status, 409, caminho || 'PATCH');
    }
    assert.ok(hist(s, k.id).some((x) => x.acao === 'CANCELADA' && x.motivo === 'mudou de cidade' && x.antes === 'ATIVA' && x.depois === 'CANCELADA'));
  } finally { s.fechar(); }
});

test('o serviço-espelho do cadastro é só leitura aqui (edite o cliente)', async () => {
  const { s, admin, cliente } = await cenario();
  try {
    const espelho = s.db.prepare("SELECT id, versao FROM contratacoes WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").get(cliente.id);
    assert.equal((await patch(admin, espelho.id, { versao: espelho.versao, escopo: 'FUTURAS', valorCentavos: 1 })).status, 409);
    for (const nome of ['suspender', 'reativar', 'cancelar']) assert.equal((await acao(admin, espelho.id, nome, { versao: espelho.versao })).status, 409, nome);
    assert.equal(s.db.prepare('SELECT versao FROM contratacoes WHERE id = ?').get(espelho.id).versao, espelho.versao);
  } finally { s.fechar(); }
});

// ---------- leitura, permissões, isolamento ----------
test('histórico e cobranças do serviço: listas na ordem, sem dado pessoal; cobranças só para quem vê financeiro', async () => {
  const { s, admin, k } = await cenario();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    await patch(admin, k.id, { versao: k.versao, escopo: 'FUTURAS', valorCentavos: 12000, motivo: 'reajuste' });
    const h = (await admin('GET', `/api/contratacoes/${k.id}/historico`)).corpo;
    assert.equal(h[0].acao, 'CRIADA');
    assert.ok(h.some((x) => x.campo === 'valor_centavos' && x.antes === '10000' && x.depois === '12000' && x.escopo === 'FUTURAS' && x.motivo === 'reajuste'));
    assert.ok(h.every((x, i) => i === 0 || x.id > h[i - 1].id));
    assert.ok(h.every((x) => typeof x.em === 'string' && !('owner_id' in x) && !('usuario_id' in x)));
    const c = (await admin('GET', `/api/contratacoes/${k.id}/cobrancas`)).corpo;
    assert.deepEqual([c.length, c[0].estado, c[0].valorCentavos, c[0].vencimento, c[0].ciclo], [1, 'PENDENTE', 12000, '2026-12-10', 1]);
    assert.ok(!('provider_txid' in c[0]) && !('providerTxid' in c[0]), 'não expõe o id do banco');

    await admin('POST', '/api/equipe', { nome: 'Caio Operador', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    assert.equal((await op('GET', `/api/contratacoes/${k.id}/historico`)).status, 200);
    assert.equal((await op('GET', `/api/contratacoes/${k.id}/cobrancas`)).status, 403);
    for (const [m, p, b] of [['PATCH', '', { versao: 1, escopo: 'FUTURAS', valorCentavos: 1 }], ['POST', '/suspender', { versao: 1 }], ['POST', '/reativar', { versao: 1 }], ['POST', '/cancelar', { versao: 1 }]]) {
      assert.equal((await op(m, `/api/contratacoes/${k.id}${p}`, b)).status, 403, `operador ${p || 'PATCH'}`);
      assert.equal((await fetch(`${s.base}/api/contratacoes/${k.id}${p}`, { method: m })).status, 401);
    }
  } finally { s.fechar(); }
});

test('isolamento: outra empresa não altera, suspende, cancela, nem lê histórico ou cobranças (404)', async () => {
  const { s, admin, k } = await cenario();
  try {
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    const outra = await s.novoUsuario('bia@b.com');
    assert.equal((await patch(outra, k.id, { versao: k.versao, escopo: 'FUTURAS', valorCentavos: 1 })).status, 404);
    for (const nome of ['suspender', 'reativar', 'cancelar']) assert.equal((await acao(outra, k.id, nome, { versao: k.versao })).status, 404, nome);
    assert.equal((await outra('GET', `/api/contratacoes/${k.id}/historico`)).status, 404);
    assert.equal((await outra('GET', `/api/contratacoes/${k.id}/cobrancas`)).status, 404);
    assert.equal((await patch(admin, 'abc', { versao: 1, escopo: 'FUTURAS', valorCentavos: 1 })).status, 404);
    const atual = (await admin('GET', `/api/contratacoes/${k.id}`)).corpo;
    assert.deepEqual([atual.versao, atual.valorCentavos, atual.status], [k.versao, 10000, 'ATIVA']);
  } finally { s.fechar(); }
});

test('serviço suspenso ou agendado também pode ser editado (sem mexer em cobrança); reativar respeita início futuro e colisão com cobrança paga', async () => {
  const { s, admin, k } = await cenario();
  try {
    const sus = (await acao(admin, k.id, 'suspender', { versao: k.versao })).corpo.contratacao;
    const ed1 = await patch(admin, k.id, { versao: sus.versao, escopo: 'FUTURAS', valorCentavos: 11000 });
    assert.deepEqual([ed1.status, ed1.corpo.contratacao.status, ed1.corpo.cobranca.acao, ed1.corpo.contratacao.valorCentavos], [200, 'SUSPENSA', 'nenhuma', 11000]);
    assert.equal(cobs(s, k.id).length, 0, 'editar suspenso não cria cobrança');

    // início passa a ser futuro enquanto suspenso → ao reativar fica AGENDADA
    const ed2 = await patch(admin, k.id, { versao: ed1.corpo.contratacao.versao, escopo: 'FUTURAS', inicio: '2026-12-09' });
    assert.equal(ed2.status, 200);
    // data que já tem pagamento registrado não vale para reativar
    s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado, pago_em) SELECT owner_id, cliente_id, id, 10000, '2026-12-25', 'PAGA', '2026-12-09 10:00:00' FROM contratacoes WHERE id = ?").run(k.id);
    const colide = await acao(admin, k.id, 'reativar', { versao: ed2.corpo.contratacao.versao, proximoVencimento: '2026-12-25' });
    assert.equal(colide.status, 409);
    const re = await acao(admin, k.id, 'reativar', { versao: ed2.corpo.contratacao.versao, proximoVencimento: '2026-12-20' });
    assert.deepEqual([re.status, re.corpo.contratacao.status], [200, 'AGENDADA']);
    // serviço agendado: editar não cria cobrança
    const ed3 = await patch(admin, k.id, { versao: re.corpo.contratacao.versao, escopo: 'FUTURAS', nomeServico: 'Yoga agendada' });
    assert.deepEqual([ed3.status, ed3.corpo.cobranca.acao], [200, 'nenhuma']);
  } finally { s.fechar(); }
});

test('ajuste aberto: uma mudança "nas futuras" ou o cancelamento o descartam', async () => {
  const { s, admin, k } = await cenario();
  try {
    const p = await patch(admin, k.id, { versao: k.versao, escopo: 'PROXIMA', valorCentavos: 7000 });
    const aberto = () => s.db.prepare('SELECT COUNT(*) n FROM contratacao_ajustes WHERE aplicado_em IS NULL AND descartado_em IS NULL').get().n;
    assert.equal(aberto(), 1);
    const f = await patch(admin, k.id, { versao: p.corpo.contratacao.versao, escopo: 'FUTURAS', valorCentavos: 11000 });
    assert.equal(aberto(), 0, 'FUTURAS substitui o ajuste da próxima');
    clock.agora = new Date('2026-12-07T15:00:00Z'); gerar(s);
    assert.equal(cobs(s, k.id)[0].valor_centavos, 11000);
    await patch(admin, k.id, { versao: f.corpo.contratacao.versao, escopo: 'PROXIMA', valorCentavos: 5000 }); // cobrança já existe: ajuste nasce consumido
    const k2 = (await admin('GET', `/api/contratacoes/${k.id}`)).corpo;
    const outro = (await admin('POST', `/api/clientes/${k.clienteId}/contratacoes`, { ...CLAUDIA, nomeServico: 'Outro', primeiroVencimento: '2027-03-10' })).corpo;
    const a2 = await patch(admin, outro.id, { versao: outro.versao, escopo: 'PROXIMA', valorCentavos: 3000 });
    assert.equal(aberto(), 1);
    await acao(admin, outro.id, 'cancelar', { versao: a2.corpo.contratacao.versao });
    assert.equal(aberto(), 0, 'cancelar descarta o ajuste');
    void k2;
  } finally { s.fechar(); }
});
