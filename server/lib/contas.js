// Ciclo de vida das contas (plataforma.db). Só toca o banco da plataforma: nenhum dado de comprador entra aqui.
// As regras valem DUAS vezes: aqui (mensagem clara) e em triggers no banco (mesmo SQL direto não burla).

export const STATUS = Object.freeze(['ATIVO', 'PENDENTE', 'TEMPORARIO', 'DESATIVADO']);

// De onde para onde se pode ir. Espelha o trigger `contas_transicao` (um teste compara os dois nas 16 combinações).
export const TRANSICOES = Object.freeze({
  PENDENTE: Object.freeze(['ATIVO', 'TEMPORARIO', 'DESATIVADO']),
  ATIVO: Object.freeze(['DESATIVADO']),
  TEMPORARIO: Object.freeze(['ATIVO', 'DESATIVADO']),
  DESATIVADO: Object.freeze(['ATIVO', 'TEMPORARIO']),
});

export class ErroConta extends Error {
  constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
}

const DIA_MS = 86_400_000;
export const TEMPORARIO_MAX_DIAS = 365;

function validarMotivo(motivo) {
  if (typeof motivo !== 'string') throw new ErroConta('Informe o motivo da alteração (3 a 160 caracteres).');
  const m = motivo.trim();
  if (m.length < 3 || m.length > 160 || [...m].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) {
    throw new ErroConta('Informe o motivo da alteração (3 a 160 caracteres, sem caracteres de controle).');
  }
  return m;
}

function validarFim(ate, agora) {
  if (typeof ate !== 'string' || ate.length > 40 || Number.isNaN(Date.parse(ate))) throw new ErroConta('Informe a data de fim do acesso temporário.');
  const fim = new Date(ate);
  if (fim <= agora) throw new ErroConta('A data de fim precisa ser futura.');
  if (fim - agora > TEMPORARIO_MAX_DIAS * DIA_MS) throw new ErroConta(`O acesso temporário pode durar no máximo 1 ano (${TEMPORARIO_MAX_DIAS} dias).`);
  return fim.toISOString();
}

function auditar(plataforma, { agora, ator, acao, contaId, detalhe }) {
  plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)')
    .run(agora.toISOString(), ator, acao, contaId, String(detalhe).slice(0, 200));
}

// Muda a situação de UMA conta. Compare-and-swap no status lido: se outro processo mudou no meio, 409.
export function alterarStatus(plataforma, { contaId, para, motivo, ate, ator = 'super_adm', agora = new Date() }) {
  if (typeof para !== 'string' || !STATUS.includes(para)) throw new ErroConta('Situação inválida.');
  const texto = validarMotivo(motivo);
  const conta = plataforma.prepare('SELECT status, uso_proprio FROM contas WHERE id = ?').get(contaId);
  if (!conta) throw new ErroConta('Conta não encontrada.', 404);
  if (conta.uso_proprio === 1) throw new ErroConta('A conta de uso próprio é sempre ATIVA e não pode ser alterada.', 409);
  if (conta.status === para) throw new ErroConta(`A conta já está ${para}.`);
  if (!TRANSICOES[conta.status].includes(para)) throw new ErroConta(`A mudança ${conta.status} → ${para} não é permitida.`);
  if (para !== 'TEMPORARIO' && ate !== undefined && ate !== null) throw new ErroConta('Só o acesso TEMPORARIO tem data de fim.');
  const fim = para === 'TEMPORARIO' ? validarFim(ate, agora) : null;

  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const r = plataforma.prepare('UPDATE contas SET status = ?, temporario_ate = ?, status_alterado_em = ? WHERE id = ? AND status = ?')
      .run(para, fim, agora.toISOString(), contaId, conta.status);
    if (Number(r.changes) !== 1) throw new ErroConta('A conta foi alterada por outra operação. Recarregue e tente de novo.', 409);
    auditar(plataforma, { agora, ator, acao: 'status_alterado', contaId, detalhe: `${conta.status}→${para}: ${texto}` });
    plataforma.exec('COMMIT');
  } catch (e) {
    plataforma.exec('ROLLBACK');
    throw e;
  }
  return { de: conta.status, para };
}

// Acessos temporários que venceram viram DESATIVADO (nada é apagado). Idempotente; devolve quantas mudaram.
export function expirarTemporarias(plataforma, agora = new Date()) {
  const vencidas = plataforma.prepare("SELECT id FROM contas WHERE status = 'TEMPORARIO' AND temporario_ate <= ?").all(agora.toISOString());
  let n = 0;
  for (const { id } of vencidas) {
    plataforma.exec('BEGIN IMMEDIATE');
    try {
      const r = plataforma.prepare("UPDATE contas SET status = 'DESATIVADO', temporario_ate = NULL, status_alterado_em = ? WHERE id = ? AND status = 'TEMPORARIO' AND temporario_ate <= ?")
        .run(agora.toISOString(), id, agora.toISOString());
      if (Number(r.changes) === 1) { auditar(plataforma, { agora, ator: 'sistema', acao: 'temporario_expirou', contaId: id, detalhe: 'TEMPORARIO→DESATIVADO' }); n += 1; }
      plataforma.exec('COMMIT');
    } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
  }
  return n;
}

// O que o Super ADM enxerga de cada conta: metadados da assinatura + NÚMEROS e BOOLEANOS. Lista fechada de campos.
export function listarContas(plataforma) {
  return plataforma.prepare(
    `SELECT c.id, c.nome, c.status, c.origem, c.uso_proprio, c.temporario_ate, c.criada_em,
            COALESCE(u.clientes_em_uso, 0) AS clientes_em_uso, u.limite,
            COALESCE(s.whatsapp_conectado, 0) AS whatsapp_conectado, COALESCE(s.pagamento_configurado, 0) AS pagamento_configurado
       FROM contas c LEFT JOIN uso_conta u ON u.conta_id = c.id LEFT JOIN status_servicos s ON s.conta_id = c.id
      ORDER BY c.id`
  ).all().map((c) => ({
    id: c.id, nome: c.nome, status: c.status, origem: c.origem, usoProprio: c.uso_proprio === 1,
    temporarioAte: c.temporario_ate, criadaEm: c.criada_em, clientesEmUso: c.clientes_em_uso, limite: c.limite,
    whatsappConectado: c.whatsapp_conectado === 1, pagamentoConfigurado: c.pagamento_configurado === 1,
  }));
}
