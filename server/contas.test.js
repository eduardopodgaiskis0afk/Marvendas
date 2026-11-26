import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBancos } from './bancos.js';
import { ErroConta, STATUS, TRANSICOES, alterarStatus, expirarTemporarias, listarContas } from './lib/contas.js';
import { garantirConta } from './lib/plataforma.js';

const AGORA = new Date('2026-11-20T12:00:00Z');
const dia = (n) => new Date(AGORA.getTime() + n * 86_400_000).toISOString();

function ambiente() {
  const { plataforma } = abrirBancos({ dir: ':memory:', processo: 'app' });
  const nova = (id, nome = `Comprador ${id}`) => garantirConta(plataforma, { id, nome, origem: 'cadastro' }, AGORA);
  // conta já PENDENTE (venda sem pagamento): nasce por INSERT, porque ATIVO → PENDENTE não é transição permitida
  const pendente = (id) => {
    plataforma.prepare("INSERT INTO contas (id, nome, status, origem, criada_em) VALUES (?, ?, 'PENDENTE', 'site', ?)").run(id, `Comprador ${id}`, AGORA.toISOString());
    plataforma.prepare('INSERT INTO uso_conta (conta_id, clientes_em_uso, atualizado_em) VALUES (?, 0, ?)').run(id, AGORA.toISOString());
    plataforma.prepare('INSERT INTO status_servicos (conta_id, atualizado_em) VALUES (?, ?)').run(id, AGORA.toISOString());
  };
  const status = (id) => plataforma.prepare('SELECT status, temporario_ate FROM contas WHERE id = ?').get(id);
  return { plataforma, nova, pendente, status };
}
const poe = (plataforma, id, st, ate = null) => plataforma.prepare('UPDATE contas SET status = ?, temporario_ate = ? WHERE id = ?').run(st, ate, id);

test('as 4 situações existem e a tabela de transições está completa', () => {
  assert.deepEqual([...STATUS].sort(), ['ATIVO', 'DESATIVADO', 'PENDENTE', 'TEMPORARIO']);
  assert.deepEqual(Object.keys(TRANSICOES).sort(), [...STATUS].sort());
});

test('o BANCO impõe as transições (trigger), idênticas à tabela do código, nas 16 combinações', () => {
  for (const de of STATUS) {
    for (const para of STATUS) {
      if (de === para) continue; // sem mudança de status: o gatilho não se aplica
      const { plataforma } = abrirBancos({ dir: ':memory:', processo: 'app' });
      // posiciona a conta no estado de origem por INSERT (o gatilho de transição só vale para UPDATE)
      plataforma.prepare('INSERT INTO contas (id, nome, status, origem, criada_em, temporario_ate) VALUES (1, ?, ?, ?, ?, ?)')
        .run('X', de, 'manual', AGORA.toISOString(), de === 'TEMPORARIO' ? dia(5) : null);
      const ate = para === 'TEMPORARIO' ? dia(7) : null;
      const up = () => plataforma.prepare('UPDATE contas SET status = ?, temporario_ate = ? WHERE id = 1').run(para, ate);
      if (TRANSICOES[de].includes(para)) {
        up();
        assert.equal(plataforma.prepare('SELECT status FROM contas WHERE id = 1').get().status, para, `${de}→${para}`);
      } else {
        assert.throws(up, /transição de status inválida/, `${de}→${para} deveria ser barrada`);
      }
    }
  }
});

test('alterarStatus: ATIVO → DESATIVADO → ATIVO, com motivo, e tudo vai para a auditoria', () => {
  const { plataforma, nova, status } = ambiente();
  nova(1);
  assert.deepEqual(alterarStatus(plataforma, { contaId: 1, para: 'DESATIVADO', motivo: 'assinatura vencida', agora: AGORA }), { de: 'ATIVO', para: 'DESATIVADO' });
  assert.equal(status(1).status, 'DESATIVADO');
  alterarStatus(plataforma, { contaId: 1, para: 'ATIVO', motivo: 'pagamento confirmado', agora: AGORA });
  assert.equal(status(1).status, 'ATIVO');
  const log = plataforma.prepare('SELECT acao, conta_id, ator, detalhe FROM audit_log ORDER BY id').all();
  assert.equal(log.length, 2);
  assert.deepEqual(log.map((l) => [l.acao, l.conta_id, l.ator]), [['status_alterado', 1, 'super_adm'], ['status_alterado', 1, 'super_adm']]);
  assert.match(log[0].detalhe, /ATIVO→DESATIVADO.*assinatura vencida/);
});

test('alterarStatus recusa: conta inexistente, status inválido, igual ao atual, transição proibida, motivo ausente', () => {
  const { plataforma, nova } = ambiente();
  nova(1);
  const tenta = (extra) => () => alterarStatus(plataforma, { contaId: 1, para: 'DESATIVADO', motivo: 'motivo ok', agora: AGORA, ...extra });
  assert.throws(tenta({ contaId: 99 }), (e) => e instanceof ErroConta && e.status === 404);
  for (const ruim of ['INEXISTENTE', 'ativo', '', null, undefined, 5, "ATIVO'; DROP TABLE contas;--"]) {
    assert.throws(tenta({ para: ruim }), (e) => e instanceof ErroConta && e.status === 400, String(ruim));
  }
  assert.throws(tenta({ para: 'ATIVO' }), /já está/);
  assert.throws(tenta({ motivo: '' }), /motivo/i);
  assert.throws(tenta({ motivo: 'x'.repeat(200) }), /motivo/i);
  assert.throws(tenta({ motivo: 'tem\u0000controle' }), /motivo/i);
  assert.throws(tenta({ motivo: undefined }), /motivo/i);
  poe(plataforma, 1, 'DESATIVADO');
  assert.throws(tenta({ para: 'PENDENTE' }), /não é permitida/);
  assert.equal(plataforma.prepare('SELECT count(*) AS n FROM audit_log').get().n, 0, 'nada recusado vira auditoria de sucesso');
});

test('TEMPORARIO exige data futura (até 1 ano); outros status não aceitam data', () => {
  const { plataforma, pendente, status } = ambiente();
  pendente(1);
  const t = (extra) => () => alterarStatus(plataforma, { contaId: 1, para: 'TEMPORARIO', motivo: 'cortesia de teste', agora: AGORA, ...extra });
  assert.throws(t({}), /data/i);
  assert.throws(t({ ate: dia(-1) }), /futura/i);
  assert.throws(t({ ate: dia(400) }), /1 ano|365/);
  assert.throws(t({ ate: 'amanhã' }), /data/i);
  assert.throws(t({ ate: 12345 }), /data/i);
  t({ ate: dia(7) })();
  assert.equal(status(1).status, 'TEMPORARIO');
  assert.equal(status(1).temporario_ate, dia(7));
  assert.throws(() => alterarStatus(plataforma, { contaId: 1, para: 'ATIVO', motivo: 'pagou', ate: dia(3), agora: AGORA }), /data/i);
  alterarStatus(plataforma, { contaId: 1, para: 'ATIVO', motivo: 'pagou', agora: AGORA });
  assert.equal(status(1).temporario_ate, null, 'a data some ao sair de TEMPORARIO');
});

test('o banco recusa data em quem não é TEMPORARIO e TEMPORARIO sem data (mesmo com SQL direto)', () => {
  const { plataforma, nova, pendente } = ambiente();
  nova(1); pendente(2);
  assert.throws(() => plataforma.prepare("UPDATE contas SET temporario_ate = ? WHERE id = 1").run(dia(3)), /TEMPORARIO/);
  assert.throws(() => plataforma.prepare("UPDATE contas SET status = 'TEMPORARIO' WHERE id = 2").run(), /TEMPORARIO/);
  assert.throws(() => plataforma.prepare("INSERT INTO contas (id, nome, status, origem, criada_em) VALUES (9, 'x', 'TEMPORARIO', 'manual', ?)").run(AGORA.toISOString()), /TEMPORARIO/);
  assert.throws(() => plataforma.prepare("INSERT INTO contas (id, nome, status, origem, criada_em) VALUES (9, 'x', 'QUALQUER', 'manual', ?)").run(AGORA.toISOString()), /CHECK|constraint/i);
});

test('compare-and-swap: duas mudanças simultâneas a partir do mesmo estado, só uma vence', () => {
  const { plataforma, nova } = ambiente();
  nova(1);
  // simula leitura velha: outro processo já mudou a conta no meio
  const velho = { prepare: (sql) => (/SELECT status/.test(sql) ? { get: () => ({ status: 'ATIVO', uso_proprio: 0 }) } : plataforma.prepare(sql)), exec: (s) => plataforma.exec(s) };
  poe(plataforma, 1, 'DESATIVADO');
  assert.throws(() => alterarStatus(velho, { contaId: 1, para: 'DESATIVADO', motivo: 'corrida simulada', agora: AGORA }), (e) => e instanceof ErroConta && e.status === 409);
});

test('conta de USO PRÓPRIO é sempre ATIVA (não dá para desativar nem pôr em temporário); só uma conta pode ser a de uso próprio', () => {
  const { plataforma, nova } = ambiente();
  nova(1); nova(2);
  plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = 1').run();
  assert.throws(() => alterarStatus(plataforma, { contaId: 1, para: 'DESATIVADO', motivo: 'tentativa', agora: AGORA }), (e) => e instanceof ErroConta && /uso próprio/.test(e.message));
  assert.throws(() => plataforma.prepare("UPDATE contas SET status = 'DESATIVADO' WHERE id = 1").run(), /uso próprio/);
  assert.throws(() => plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = 2').run(), /UNIQUE|constraint/i);
  assert.throws(() => plataforma.prepare('UPDATE contas SET uso_proprio = 2 WHERE id = 2').run(), /CHECK|constraint/i);
  plataforma.prepare('UPDATE contas SET uso_proprio = 0 WHERE id = 1').run();
  plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = 2').run();
});

test('expirarTemporarias: vencida vira DESATIVADO (auditoria "sistema"); a que ainda não venceu continua', () => {
  const { plataforma, nova, pendente, status } = ambiente();
  pendente(1); pendente(2); nova(3);
  for (const id of [1, 2]) { alterarStatus(plataforma, { contaId: id, para: 'TEMPORARIO', motivo: 'cortesia', ate: id === 1 ? dia(1) : dia(10), agora: AGORA }); }
  assert.equal(expirarTemporarias(plataforma, new Date(AGORA.getTime() + 2 * 86_400_000)), 1);
  assert.equal(status(1).status, 'DESATIVADO');
  assert.equal(status(1).temporario_ate, null);
  assert.equal(status(2).status, 'TEMPORARIO');
  assert.equal(status(3).status, 'ATIVO');
  const l = plataforma.prepare("SELECT ator, acao, conta_id FROM audit_log WHERE ator = 'sistema'").all();
  assert.deepEqual(l.map((x) => [x.acao, x.conta_id]), [['temporario_expirou', 1]]);
  assert.equal(expirarTemporarias(plataforma, new Date(AGORA.getTime() + 2 * 86_400_000)), 0, 'idempotente');
});

test('auditoria só acrescenta (UPDATE/DELETE barrados) e o detalhe é curto', () => {
  const { plataforma, nova } = ambiente();
  nova(1);
  alterarStatus(plataforma, { contaId: 1, para: 'DESATIVADO', motivo: 'teste de auditoria', agora: AGORA });
  assert.throws(() => plataforma.prepare("UPDATE audit_log SET acao = 'x'").run(), /somente de acréscimo/);
  assert.throws(() => plataforma.prepare('DELETE FROM audit_log').run(), /somente de acréscimo/);
  assert.throws(() => plataforma.prepare("INSERT INTO audit_log (em, ator, acao, detalhe) VALUES ('x', 'super_adm', 'a', ?)").run('x'.repeat(300)), /CHECK|constraint/i);
  assert.throws(() => plataforma.prepare("INSERT INTO audit_log (em, ator, acao, detalhe) VALUES ('x', 'hacker', 'a', '')").run(), /CHECK|constraint/i);
});

test('listarContas devolve SÓ metadados e números (lista fechada de campos)', () => {
  const { plataforma, nova } = ambiente();
  nova(1, 'Ana Silva'); nova(2, 'Bruno Lima');
  plataforma.prepare('UPDATE uso_conta SET clientes_em_uso = 5, limite = 10 WHERE conta_id = 1').run();
  plataforma.prepare('UPDATE status_servicos SET whatsapp_conectado = 1 WHERE conta_id = 1').run();
  const lista = listarContas(plataforma);
  assert.equal(lista.length, 2);
  assert.deepEqual(Object.keys(lista[0]).sort(), ['clientesEmUso', 'contatoEmail', 'contatoWhatsapp', 'criadaEm', 'duracaoDias', 'id', 'limite', 'nome', 'origem', 'pagamentoConfigurado', 'planoNome', 'status', 'temporarioAte', 'usoProprio', 'valorCentavos', 'venceEm', 'whatsappConectado']);
  const a = lista.find((c) => c.id === 1);
  assert.deepEqual([a.clientesEmUso, a.limite, a.whatsappConectado, a.pagamentoConfigurado, a.usoProprio], [5, 10, true, false, false]);
});
