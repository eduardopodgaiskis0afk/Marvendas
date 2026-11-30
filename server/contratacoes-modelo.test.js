import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrar } from './db.js';
import { subir, novoProduto, criarCliente } from './test-utils.js';
import { reconciliarEspelhos } from './lib/contratacoes.js';

// S2: contratação = o serviço de UM cliente, com regras próprias. O banco garante o que o código não pode esquecer:
// empresa consistente (tenant), histórico que só acrescenta, cobrança PAGA imutável e uma cobrança viva por ciclo.
const AGORA = new Date('2026-12-01T15:00:00Z'); // 12:00 em São Paulo
const relogio = () => AGORA;

async function cenario() {
  const s = await subir(relogio);
  const admin = await s.novoUsuario('ana@b.com');
  const dono = s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('ana@b.com').id;
  const plano = await novoProduto(admin, { nome: 'Mensal', valorCentavos: 10000, diasValidade: 30 });
  return { s, admin, dono, plano };
}
const BASE = { nome_servico: 'Yoga', valor_centavos: 10000, inicio: '2026-12-01', validade_inicio: '2026-12-01', primeiro_vencimento: '2026-12-10', proximo_vencimento: '2026-12-10', modalidade: 'DATA_FIXA_MENSAL', dia_fixo: 10, status: 'ATIVA' };
function inserirContratacao(db, dono, clienteId, extra = {}) {
  const d = { owner_id: dono, cliente_id: clienteId, ...BASE, ...extra };
  const cols = Object.keys(d);
  const info = db.prepare(`INSERT INTO contratacoes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(d));
  return Number(info.lastInsertRowid);
}
const inserirCobranca = (db, dono, cliente, contratacao, venc, estado = 'PENDENTE', extra = {}) => {
  const pago = estado === 'PAGA' ? "'2026-12-02 10:00:00'" : 'NULL';
  const info = db.prepare(`INSERT INTO cobrancas (owner_id, cliente_id, contratacao_id, valor_centavos, vencimento_ref, estado, pago_em) VALUES (?, ?, ?, ?, ?, ?, ${pago})`)
    .run(dono, cliente, contratacao, extra.valor ?? 10000, venc, estado);
  return Number(info.lastInsertRowid);
};

// ---------- estrutura ----------
test('CHECKs: modalidade, campos da modalidade, datas, valor e status inconsistentes são recusados', async () => {
  const { s, admin, dono, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    const ruins = [
      { modalidade: 'QUINZENAL' }, { dia_fixo: null }, { dia_fixo: 32 }, { dia_fixo: 0 },
      { modalidade: 'INTERVALO_DIAS', dia_fixo: null, intervalo: null }, { modalidade: 'INTERVALO_DIAS', dia_fixo: null, intervalo: 0 }, { modalidade: 'INTERVALO_DIAS', dia_fixo: null, intervalo: 3651 },
      { modalidade: 'INTERVALO_MESES', intervalo: 3, dia_fixo: null }, { modalidade: 'PERSONALIZADA', dia_fixo: null, datas_personalizadas: null }, { modalidade: 'PERSONALIZADA', dia_fixo: null, datas_personalizadas: 'não-json' },
      { primeiro_vencimento: '2026-11-30' },           // primeiro vencimento antes do início
      { inicio: '01/12/2026' }, { proximo_vencimento: 'amanhã' }, { valor_centavos: -1 }, { valor_centavos: 100_000_000 },
      { nome_servico: '   ' }, { nome_servico: 'x'.repeat(81) }, { status: 'PAUSADA' }, { periodo_inicial: 'DESCONTO' }, { politica_atraso: 'QUALQUER' },
      { aviso_antes: 'x' }, { aviso_apos: '{"a":1}' }, { aviso_no_vencimento: 2 }, { proximo_vencimento: null }, // sem próximo só vale para pagamento único/encerrada
      { validade_dias: 0 }, { origem: 'OUTRA' }, { valor_primeiro_centavos: -5 },
    ];
    for (const ruim of ruins) assert.throws(() => inserirContratacao(s.db, dono, c.id, ruim), /constraint|CHECK|NOT NULL/i, JSON.stringify(ruim));
    // e os válidos entram
    inserirContratacao(s.db, dono, c.id);
    inserirContratacao(s.db, dono, c.id, { modalidade: 'INTERVALO_DIAS', dia_fixo: null, intervalo: 15 });
    inserirContratacao(s.db, dono, c.id, { modalidade: 'INTERVALO_MESES', intervalo: 3, dia_fixo: 10 });
    inserirContratacao(s.db, dono, c.id, { modalidade: 'UNICA', dia_fixo: null, proximo_vencimento: null });
    inserirContratacao(s.db, dono, c.id, { modalidade: 'PERSONALIZADA', dia_fixo: null, datas_personalizadas: '["2026-12-20","2027-01-05"]' });
    inserirContratacao(s.db, dono, c.id, { status: 'CANCELADA', proximo_vencimento: null });
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM contratacoes WHERE origem = ?').get('MANUAL').n, 6);
  } finally { s.fechar(); }
});

test('empresa consistente no banco: cliente/plano de outra empresa e troca de dono são recusados', async () => {
  const { s, admin, dono, plano } = await cenario();
  try {
    const outra = await s.novoUsuario('bia@b.com');
    const donoB = s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('bia@b.com').id;
    const planoB = await novoProduto(outra, { nome: 'Dela' });
    const cA = await criarCliente(admin, plano, { nome: 'Cláudia' });
    const cB = await criarCliente(outra, planoB, { nome: 'Cláudia' }); // mesmo nome, outra empresa
    assert.throws(() => inserirContratacao(s.db, dono, cB.id), /empresa/i, 'cliente de outra empresa');
    assert.throws(() => inserirContratacao(s.db, donoB, cA.id), /empresa/i);
    assert.throws(() => inserirContratacao(s.db, dono, cA.id, { produto_id: planoB.id }), /empresa/i, 'plano de outra empresa');
    const id = inserirContratacao(s.db, dono, cA.id, { produto_id: plano.id });
    assert.throws(() => s.db.prepare('UPDATE contratacoes SET owner_id = ? WHERE id = ?').run(donoB, id), /imut|empresa/i);
    assert.throws(() => s.db.prepare('UPDATE contratacoes SET cliente_id = ? WHERE id = ?').run(cB.id, id), /imut|empresa/i);
    assert.throws(() => s.db.prepare('UPDATE contratacoes SET produto_id = ? WHERE id = ?').run(planoB.id, id), /empresa/i);
  } finally { s.fechar(); }
});

test('histórico é append-only (sem UPDATE nem DELETE) e só aceita ações conhecidas', async () => {
  const { s, admin, dono, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    const id = inserirContratacao(s.db, dono, c.id);
    const ins = (acao, escopo = null) => s.db.prepare('INSERT INTO contratacao_historico (owner_id, contratacao_id, usuario_id, em, acao, campo, antes, depois, escopo, motivo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(dono, id, dono, '2026-12-01T15:00:00Z', acao, 'valor_centavos', '10000', '12000', escopo, 'reajuste');
    ins('ALTERADA', 'FUTURAS'); ins('ALTERADA', 'PROXIMA');
    assert.throws(() => ins('ALTERADA', 'TODAS'), /constraint|CHECK/i);
    assert.throws(() => ins('APAGADA'), /constraint|CHECK/i);
    assert.throws(() => s.db.prepare("UPDATE contratacao_historico SET depois = '1'").run(), /append-only/);
    assert.throws(() => s.db.prepare('DELETE FROM contratacao_historico').run(), /append-only/);
  } finally { s.fechar(); }
});

// ---------- cobranças ----------
test('cobrança só liga a contratação da MESMA empresa e do MESMO cliente', async () => {
  const { s, admin, dono, plano } = await cenario();
  try {
    const outra = await s.novoUsuario('bia@b.com');
    const planoB = await novoProduto(outra, { nome: 'Dela' });
    const c1 = await criarCliente(admin, plano, { nome: 'Cláudia' });
    const c2 = await criarCliente(admin, plano, { nome: 'Augusto' });
    const cB = await criarCliente(outra, planoB, { nome: 'Cláudia' });
    const donoB = s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get('bia@b.com').id;
    const k = inserirContratacao(s.db, dono, c1.id);
    assert.throws(() => inserirCobranca(s.db, dono, c2.id, k, '2026-12-10'), /contrata/i, 'outro cliente');
    assert.throws(() => inserirCobranca(s.db, donoB, cB.id, k, '2026-12-10'), /contrata/i, 'outra empresa');
    inserirCobranca(s.db, dono, c1.id, k, '2026-12-10');
  } finally { s.fechar(); }
});

test('uma cobrança VIVA por contratação e vencimento; cancelada/expirada libera; dois serviços do mesmo cliente no mesmo dia convivem', async () => {
  const { s, admin, dono, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    const yoga = inserirContratacao(s.db, dono, c.id);
    const musc = inserirContratacao(s.db, dono, c.id, { nome_servico: 'Musculação' });
    const a = inserirCobranca(s.db, dono, c.id, yoga, '2026-12-10');
    assert.throws(() => inserirCobranca(s.db, dono, c.id, yoga, '2026-12-10'), /UNIQUE/i, 'duplicada no ciclo');
    inserirCobranca(s.db, dono, c.id, musc, '2026-12-10'); // outro serviço, mesmo dia: ok (o índice antigo por cliente caiu)
    s.db.prepare("UPDATE cobrancas SET estado = 'CANCELADA', cancelada_motivo = 'SUBSTITUIDA' WHERE id = ?").run(a);
    const nova = inserirCobranca(s.db, dono, c.id, yoga, '2026-12-10');   // a cancelada libera o ciclo
    assert.throws(() => inserirCobranca(s.db, dono, c.id, yoga, '2026-12-10', 'REVISAO_MANUAL'), /UNIQUE/i);
    s.db.prepare("UPDATE cobrancas SET estado = 'PAGA', pago_em = '2026-12-09 10:00:00' WHERE id = ?").run(nova);
    assert.throws(() => inserirCobranca(s.db, dono, c.id, yoga, '2026-12-10'), /UNIQUE/i, 'ciclo já pago');
    assert.throws(() => s.db.prepare("UPDATE cobrancas SET cancelada_motivo = 'INVENTADO' WHERE id = ?").run(a), /constraint|CHECK/i);
    // legado (sem contratação) continua protegido por cliente + vencimento
    inserirCobranca(s.db, dono, c.id, null, '2026-12-20');
    assert.throws(() => inserirCobranca(s.db, dono, c.id, null, '2026-12-20'), /UNIQUE/i);
  } finally { s.fechar(); }
});

test('cobrança PAGA é imutável (valor, vencimento, vínculo, estado, pagamento) e não pode ser apagada', async () => {
  const { s, admin, dono, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    const k = inserirContratacao(s.db, dono, c.id);
    const k2 = inserirContratacao(s.db, dono, c.id, { nome_servico: 'Outro' });
    const paga = inserirCobranca(s.db, dono, c.id, k, '2026-12-10', 'PAGA');
    const mudancas = [
      "valor_centavos = 1", "vencimento_ref = '2027-01-10'", "estado = 'CANCELADA'", "pago_em = '2026-12-03 10:00:00'", "provider_txid = 'x'",
      'contratacao_id = NULL', `contratacao_id = ${k2}`, `cliente_id = ${c.id + 1}`, 'owner_id = 999', 'produto_id = 1', "cancelada_motivo = 'MANUAL'",
    ];
    for (const m of mudancas) assert.throws(() => s.db.prepare(`UPDATE cobrancas SET ${m} WHERE id = ?`).run(paga), /imut|PAGA|constraint|FOREIGN/i, m);
    assert.throws(() => s.db.prepare('DELETE FROM cobrancas WHERE id = ?').run(paga), /PAGA/i);
    // o que não é "fato financeiro" continua editável
    s.db.prepare("UPDATE cobrancas SET atualizado_em = '2026-12-05 00:00:00' WHERE id = ?").run(paga);
    // pendente muda à vontade
    const pend = inserirCobranca(s.db, dono, c.id, k, '2027-01-10');
    s.db.prepare('UPDATE cobrancas SET valor_centavos = 12000 WHERE id = ?').run(pend);
    s.db.prepare('DELETE FROM cobrancas WHERE id = ?').run(pend);
  } finally { s.fechar(); }
});

test('remover o cliente cancela as contratações vivas (com histórico) e preserva as já encerradas', async () => {
  const { s, admin, dono, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    const viva = inserirContratacao(s.db, dono, c.id, { nome_servico: 'Viva' });
    const susp = inserirContratacao(s.db, dono, c.id, { nome_servico: 'Suspensa', status: 'SUSPENSA' });
    const enc = inserirContratacao(s.db, dono, c.id, { nome_servico: 'Encerrada', status: 'ENCERRADA', modalidade: 'UNICA', dia_fixo: null, proximo_vencimento: null });
    await admin('DELETE', `/api/clientes/${c.id}`);
    const st = (id) => s.db.prepare('SELECT status FROM contratacoes WHERE id = ?').get(id).status;
    assert.deepEqual([st(viva), st(susp), st(enc)], ['CANCELADA', 'CANCELADA', 'ENCERRADA']);
    const h = s.db.prepare("SELECT contratacao_id FROM contratacao_historico WHERE acao = 'CANCELADA' ORDER BY contratacao_id").all().map((x) => x.contratacao_id);
    assert.ok(h.includes(viva) && h.includes(susp) && !h.includes(enc));
  } finally { s.fechar(); }
});

test('plano-modelo ganha só os PADRÕES (nulos por padrão) e eles são validados', async () => {
  const { s, dono } = await cenario();
  try {
    const ins = (extra) => { const d = { owner_id: dono, nome: 'P', valor_centavos: 100, ...extra }; const cols = Object.keys(d); s.db.prepare(`INSERT INTO produtos (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(d)); };
    ins({}); ins({ modalidade_padrao: 'DATA_FIXA_MENSAL', dia_fixo_padrao: 10 }); ins({ modalidade_padrao: 'INTERVALO_DIAS', intervalo_padrao: 15 });
    for (const ruim of [{ modalidade_padrao: 'X' }, { dia_fixo_padrao: 40 }, { intervalo_padrao: 0 }, { intervalo_padrao: 3651 }]) assert.throws(() => ins(ruim), /constraint|CHECK/i);
  } finally { s.fechar(); }
});

// ---------- espelho do cadastro legado (a tela ainda grava em clientes; a contratação acompanha) ----------
const doCliente = (s, id) => s.db.prepare("SELECT * FROM contratacoes WHERE cliente_id = ? AND origem = 'CLIENTE_LEGADO'").get(id);

test('espelho: criar, trocar de plano, renovar e importar mantêm a contratação igual ao cadastro do cliente', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    let k = doCliente(s, c.id);
    assert.deepEqual([k.nome_servico, k.valor_centavos, k.modalidade, k.intervalo, k.validade_dias, k.status, k.proximo_vencimento, k.produto_id], ['Mensal', 10000, 'INTERVALO_DIAS', 30, 30, 'ATIVA', c.vencimento, plano.id]);
    assert.equal(k.origem, 'CLIENTE_LEGADO');
    assert.equal(k.politica_atraso, 'RECOMECAR_NO_PAGAMENTO');
    assert.ok(k.inicio <= k.primeiro_vencimento);

    const r = await admin('POST', `/api/clientes/${c.id}/renovar`, { vencimentoAtual: c.vencimento });
    assert.equal(r.status, 200);
    k = doCliente(s, c.id);
    assert.equal(k.proximo_vencimento, r.corpo.vencimento);
    const cobr = s.db.prepare("SELECT contratacao_id FROM cobrancas WHERE cliente_id = ? AND estado = 'PAGA'").get(c.id);
    assert.equal(cobr.contratacao_id, k.id, 'a cobrança paga da renovação fica ligada à contratação');
    assert.ok(Number(s.db.prepare('SELECT versao FROM contratacoes WHERE id = ?').get(k.id).versao) > 1);

    const anual = await novoProduto(admin, { nome: 'Anual', valorCentavos: 90000, diasValidade: 365 });
    const e = await admin('PUT', `/api/clientes/${c.id}`, { nome: 'Cláudia', produtoId: anual.id });
    k = doCliente(s, c.id);
    assert.deepEqual([k.nome_servico, k.valor_centavos, k.intervalo, k.proximo_vencimento], ['Anual', 90000, 365, e.corpo.vencimento]);
    assert.equal(s.db.prepare('SELECT COUNT(*) n FROM contratacoes WHERE cliente_id = ?').get(c.id).n, 1, 'um espelho por cliente');
    const h = s.db.prepare('SELECT campo FROM contratacao_historico WHERE contratacao_id = ? AND acao = ?').all(k.id, 'ALTERADA').map((x) => x.campo);
    assert.ok(h.includes('proximo_vencimento') && h.includes('valor_centavos'), `histórico: ${h}`);

    const imp = await admin('POST', '/api/clientes/importar', { csv: 'nome;plano;vencimento\nDavi;Anual;2027-02-01', confirmar: true });
    assert.equal(imp.corpo.importados, 1);
    const davi = s.db.prepare("SELECT id FROM clientes WHERE nome = 'Davi'").get().id;
    assert.equal(doCliente(s, davi).proximo_vencimento, '2027-02-01');
  } finally { s.fechar(); }
});

test('espelho: plano sem validade = pagamento único sem vencimento; e remover o cliente cancela o espelho', async () => {
  const { s, admin } = await cenario();
  try {
    const vit = await novoProduto(admin, { nome: 'Vitalício', diasValidade: null });
    const c = await criarCliente(admin, vit, { nome: 'Eli' });
    const k = doCliente(s, c.id);
    assert.deepEqual([k.modalidade, k.proximo_vencimento, k.validade_dias, k.status, k.politica_atraso], ['UNICA', null, null, 'ATIVA', 'MANTER_CALENDARIO']);
    await admin('DELETE', `/api/clientes/${c.id}`);
    assert.equal(doCliente(s, c.id).status, 'CANCELADA');
  } finally { s.fechar(); }
});

test('reconciliar: cria o espelho que faltar e corrige o que divergiu (idempotente)', async () => {
  const { s, admin, plano } = await cenario();
  try {
    const c = await criarCliente(admin, plano, { nome: 'Cláudia' });
    s.db.prepare('DELETE FROM contratacoes WHERE cliente_id = ?').run(c.id);                       // faltando
    const c2 = await criarCliente(admin, plano, { nome: 'Bia' });
    s.db.prepare("UPDATE clientes SET vencimento = '2027-05-05' WHERE id = ?").run(c2.id);        // divergente
    const r = reconciliarEspelhos(s.db, AGORA);
    assert.deepEqual([r.criados, r.corrigidos], [1, 1]);
    assert.equal(doCliente(s, c.id).proximo_vencimento, c.vencimento);
    assert.equal(doCliente(s, c2.id).proximo_vencimento, '2027-05-05');
    assert.deepEqual(reconciliarEspelhos(s.db, AGORA), { criados: 0, corrigidos: 0 });
  } finally { s.fechar(); }
});

// ---------- migração do legado ----------
function bancoAntigo() {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-s2-'));
  const reais = path.join(import.meta.dirname, 'migrations', 'privado');
  for (const f of fs.readdirSync(reais).filter((n) => /^0(0\d|1[0-3])_/.test(n))) fs.copyFileSync(path.join(reais, f), path.join(pasta, f));
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrar(db, pasta);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana', 'ana@b.com', 'x')").run();
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Bia', 'bia@b.com', 'x')").run();
  db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos, dias_validade) VALUES (1, 'Mensal', 2990, 30)").run();
  db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos, dias_validade) VALUES (1, 'Vitalício', 9900, NULL)").run();
  db.prepare("INSERT INTO produtos (owner_id, nome, valor_centavos, dias_validade) VALUES (2, 'Dela', 5000, 3650)").run();
  const cli = db.prepare('INSERT INTO clientes (owner_id, nome, produto_id, vencimento, criado_em, excluido_em) VALUES (?, ?, ?, ?, ?, ?)');
  cli.run(1, 'Cláudia', 1, '2026-12-20', '2026-11-01 10:00:00', null);   // 1
  cli.run(1, 'Vitalícia', 2, null, '2026-10-01 10:00:00', null);         // 2
  cli.run(1, 'Removida', 1, '2026-11-10', '2026-09-01 10:00:00', '2026-11-11 10:00:00'); // 3
  cli.run(1, 'Sem plano', null, null, '2026-11-01 10:00:00', null);      // 4
  cli.run(1, 'Criada depois do vencimento', 1, '2026-10-05', '2026-11-20 10:00:00', null); // 5 (vencimento anterior à criação)
  cli.run(2, 'Cláudia', 3, '2027-01-01', '2026-11-01 10:00:00', null);   // 6: mesma pessoa, outra empresa
  const cob = db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, produto_id, valor_centavos, vencimento_ref, estado, pago_em) VALUES (?, ?, ?, ?, ?, ?, ?)");
  cob.run(1, 1, 1, 2990, '2026-11-20', 'PAGA', '2026-11-19 10:00:00');
  cob.run(1, 1, 1, 2990, '2026-12-20', 'PENDENTE', null);
  cob.run(1, 1, 1, 2990, '2026-10-20', 'EXPIRADA', null);
  return db;
}

test('migração: cada cliente com plano vira 1 contratação sem mudar nenhum vencimento; cobranças ganham vínculo; nada vira de outra empresa', () => {
  const db = bancoAntigo();
  assert.deepEqual(migrar(db), ['014_contratacoes.sql', '015_contratacao_ajustes.sql', '016_templates.sql', '017_config_conta.sql', '018_notificacoes.sql', '019_whatsapp.sql', '020_outbox.sql', '021_regua.sql', '022_assinatura.sql', '023_formatos_data.sql', '024_saude_whatsapp.sql', '025_evolution.sql', '026_limite_telas.sql', '027_custos_plano.sql', '028_despesas_vinculo.sql', '029_whatsapp_metodos.sql', '030_meta_webhook_evento.sql', '031_whatsapp_queda.sql', '032_fim_simulacao.sql', '033_whatsapp_sistema.sql', '034_pagina_pagamento.sql', '035_mensagens_agendadas.sql', '036_cobranca_agrupada.sql']);
  const k = (id) => db.prepare('SELECT * FROM contratacoes WHERE cliente_id = ?').get(id);
  const a = k(1);
  assert.deepEqual([a.owner_id, a.nome_servico, a.valor_centavos, a.modalidade, a.intervalo, a.validade_dias, a.proximo_vencimento, a.status, a.origem, a.politica_atraso, a.produto_id],
    [1, 'Mensal', 2990, 'INTERVALO_DIAS', 30, 30, '2026-12-20', 'ATIVA', 'CLIENTE_LEGADO', 'RECOMECAR_NO_PAGAMENTO', 1]);
  assert.ok(a.inicio <= a.primeiro_vencimento && a.inicio === '2026-11-01');
  const v = k(2);
  assert.deepEqual([v.modalidade, v.proximo_vencimento, v.validade_dias, v.status, v.inicio, v.primeiro_vencimento], ['UNICA', null, null, 'ATIVA', '2026-10-01', '2026-10-01']);
  assert.equal(k(3).status, 'CANCELADA');
  assert.equal(k(4), undefined, 'cliente sem plano não ganha contratação');
  const e = k(5);
  assert.deepEqual([e.inicio, e.primeiro_vencimento, e.proximo_vencimento], ['2026-10-05', '2026-10-05', '2026-10-05'], 'início nunca depois do vencimento');
  const dela = k(6);
  assert.deepEqual([dela.owner_id, dela.nome_servico, dela.intervalo], [2, 'Dela', 3650]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM contratacoes').get().n, 5);
  // vencimento do cliente intacto (cache continua valendo)
  assert.equal(db.prepare('SELECT vencimento FROM clientes WHERE id = 1').get().vencimento, '2026-12-20');
  // cobranças: ligadas à contratação do cliente; histórico MIGRADA registrado
  assert.deepEqual(db.prepare('SELECT DISTINCT contratacao_id FROM cobrancas').all().map((x) => x.contratacao_id), [a.id]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM contratacao_historico WHERE acao = 'MIGRADA'").get().n, 5);
  assert.deepEqual(migrar(db), [], 'idempotente');
  // e o banco migrado já protege: PAGA imutável
  assert.throws(() => db.prepare("UPDATE cobrancas SET valor_centavos = 1 WHERE estado = 'PAGA'").run(), /PAGA/i);
});
