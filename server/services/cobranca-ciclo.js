import { hoje, somarDias } from '../lib/datas.js';
import { dataDeGeracao } from '../lib/contratacoes.js';

// Cobrança do ciclo de uma contratação (S4). Uma cobrança VIVA por (contratacao, vencimento): o índice único do banco garante;
// aqui ficam as regras de quando ela nasce e de como acompanha as alterações. Cobrança PAGA nunca é tocada (gatilho no banco).
// Vale para TODO serviço ativo, inclusive o espelho do cadastro do cliente: a renovação manual passa a dar baixa na cobrança pendente.
const VIVAS = "('PENDENTE', 'PAGA', 'REVISAO_MANUAL')";
const jsonLista = (t) => { try { return JSON.parse(t); } catch { return []; } };

const preparados = new WeakMap();
function sql(db) {
  if (!preparados.has(db)) {
    preparados.set(db, {
      ativas: db.prepare(
        `SELECT k.* FROM contratacoes k JOIN clientes c ON c.id = k.cliente_id
          WHERE k.status = 'ATIVA' AND k.proximo_vencimento IS NOT NULL AND c.excluido_em IS NULL AND c.anonimizado_em IS NULL AND (? IS NULL OR k.owner_id = ?)
            AND NOT EXISTS (SELECT 1 FROM assinatura_local a WHERE a.owner_id = k.owner_id AND a.status IN ('PENDENTE', 'DESATIVADO'))`
      ),
      desatualizadas: db.prepare(
        `SELECT b.id, b.owner_id, b.contratacao_id, b.vencimento_ref, b.provider_txid, k.proximo_vencimento AS proximo
           FROM cobrancas b JOIN contratacoes k ON k.id = b.contratacao_id
          WHERE b.estado = 'PENDENTE' AND k.status = 'ATIVA' AND k.proximo_vencimento IS NOT NULL AND b.vencimento_ref <> k.proximo_vencimento AND (? IS NULL OR b.owner_id = ?)`
      ),
      semDono: db.prepare(
        `SELECT b.id, k.status AS status_servico, c.excluido_em, c.anonimizado_em
           FROM cobrancas b JOIN contratacoes k ON k.id = b.contratacao_id JOIN clientes c ON c.id = b.cliente_id
          WHERE b.estado = 'PENDENTE' AND (k.status IN ('SUSPENSA', 'CANCELADA', 'ENCERRADA') OR c.excluido_em IS NOT NULL OR c.anonimizado_em IS NOT NULL) AND (? IS NULL OR b.owner_id = ?)`
      ),
      cancelar: db.prepare("UPDATE cobrancas SET estado = 'CANCELADA', cancelada_motivo = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ? AND estado = 'PENDENTE'"),
      reapontar: db.prepare("UPDATE cobrancas SET vencimento_ref = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ? AND estado = 'PENDENTE' AND provider_txid IS NULL"),
      existe: db.prepare(`SELECT 1 FROM cobrancas WHERE contratacao_id = ? AND vencimento_ref = ? AND estado IN ${VIVAS}`),
      ciclos: db.prepare("SELECT COUNT(DISTINCT vencimento_ref) n FROM cobrancas WHERE contratacao_id = ? AND estado <> 'CANCELADA'"),
      ajusteAberto: db.prepare('SELECT * FROM contratacao_ajustes WHERE contratacao_id = ? AND aplicado_em IS NULL AND descartado_em IS NULL'),
      aplicarAjuste: db.prepare('UPDATE contratacao_ajustes SET aplicado_em = ?, cobranca_id = ? WHERE id = ?'),
      inserir: db.prepare(
        `INSERT INTO cobrancas (owner_id, cliente_id, produto_id, contratacao_id, valor_centavos, vencimento_ref, estado, periodo_inicio, periodo_fim, ciclo)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?, ?)`
      ),
    });
  }
  return preparados.get(db);
}

// Valor e período da cobrança que vence em `ref` (proporcional no 1º ciclo; ajuste "só a próxima" vale uma vez).
export function dadosDoCiclo(db, k, ref, { consumirAjuste = false, agora = new Date(), cobrancaId = null } = {}) {
  const q = sql(db);
  const ciclo = q.ciclos.get(k.id).n + 1;
  let valor = k.valor_centavos;
  if (k.periodo_inicial === 'PROPORCIONAL' && ciclo === 1 && ref === k.primeiro_vencimento && k.valor_primeiro_centavos !== null) valor = k.valor_primeiro_centavos;
  const ajuste = q.ajusteAberto.get(k.id);
  if (ajuste) {
    valor = ajuste.valor_centavos;
    if (consumirAjuste) q.aplicarAjuste.run(agora.toISOString(), cobrancaId, ajuste.id);
  }
  const periodoInicio = ciclo === 1 ? k.validade_inicio : ref;
  const periodoFim = k.validade_dias ? somarDias(periodoInicio, k.validade_dias) : null;
  return { valor, ciclo, periodoInicio, periodoFim, ajusteId: ajuste?.id ?? null };
}

// Marca o ajuste "só a próxima" como usado pela cobrança que acabou de nascer.
export function consumirAjuste(db, ajusteId, agora, cobrancaId) {
  sql(db).aplicarAjuste.run(agora.toISOString(), cobrancaId, ajusteId);
}

// Cria as cobranças que já deviam existir (data do primeiro aviso chegou). Idempotente: roda quantas vezes quiser.
export function gerarCobrancasDevidas(db, agora = new Date(), dono = null) {
  const q = sql(db);
  const dia = hoje(agora);
  let criadas = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const k of q.ativas.all(dono, dono)) {
      const ref = k.proximo_vencimento;
      if (dataDeGeracao({ inicio: k.inicio, vencimento: ref, antes: jsonLista(k.aviso_antes) }) > dia) continue;
      if (q.existe.get(k.id, ref)) continue;
      const d = dadosDoCiclo(db, k, ref);
      const info = q.inserir.run(k.owner_id, k.cliente_id, k.produto_id, k.id, d.valor, ref, d.periodoInicio, d.periodoFim, d.ciclo);
      if (d.ajusteId) q.aplicarAjuste.run(agora.toISOString(), Number(info.lastInsertRowid), d.ajusteId);
      criadas += 1;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { criadas };
}

// Põe as cobranças PENDENTES em dia com o estado dos serviços (a régua calcula do estado, nunca de fila antiga):
//  - serviço suspenso/cancelado/encerrado ou cliente removido → cancela a cobrança (e com ela os avisos);
//  - vencimento do serviço mudou → a cobrança acompanha (no lugar, se não há tentativa de pagamento; senão é substituída
//    e o gerador cria a nova). Cobrança PAGA nunca é tocada.
export function sincronizarCobrancas(db, dono = null) {
  const q = sql(db);
  const r = { canceladas: 0, reapontadas: 0, substituidas: 0 };
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const b of q.semDono.all(dono, dono)) {
      const motivo = b.excluido_em || b.anonimizado_em ? 'CLIENTE_REMOVIDO' : b.status_servico === 'SUSPENSA' ? 'SUSPENSAO' : 'CANCELAMENTO_SERVICO';
      if (Number(q.cancelar.run(motivo, b.id).changes) === 1) r.canceladas += 1;
    }
    for (const b of q.desatualizadas.all(dono, dono)) {
      if (q.existe.get(b.contratacao_id, b.proximo)) { if (Number(q.cancelar.run('SUBSTITUIDA', b.id).changes) === 1) r.substituidas += 1; continue; }
      if (b.provider_txid === null) { if (Number(q.reapontar.run(b.proximo, b.id).changes) === 1) r.reapontadas += 1; continue; }
      if (Number(q.cancelar.run('SUBSTITUIDA', b.id).changes) === 1) r.substituidas += 1;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return r;
}

// O que o gerador criaria agora (sem criar nada): para a "simulação" da régua.
export function cobrancasDevidas(db, agora = new Date(), dono = null) {
  const q = sql(db);
  const dia = hoje(agora);
  return q.ativas.all(dono, dono)
    .filter((k) => dataDeGeracao({ inicio: k.inicio, vencimento: k.proximo_vencimento, antes: jsonLista(k.aviso_antes) }) <= dia && !q.existe.get(k.id, k.proximo_vencimento))
    .map((k) => ({ contratacaoId: k.id, clienteId: k.cliente_id, servico: k.nome_servico, vencimento: k.proximo_vencimento }));
}
