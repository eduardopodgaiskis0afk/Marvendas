import { hoje, somarDias } from '../lib/datas.js';
import { dataDeGeracao } from '../lib/contratacoes.js';

// Cobrança do ciclo de uma contratação (S4). Uma cobrança VIVA por (contratacao, vencimento): o índice único do banco garante;
// aqui ficam as regras de quando ela nasce e de como acompanha as alterações. Cobrança PAGA nunca é tocada (gatilho no banco).
// Por enquanto só serviços MANUAL: o espelho do cadastro continua sendo cobrado pela renovação manual até a S6.
const VIVAS = "('PENDENTE', 'PAGA', 'REVISAO_MANUAL')";
const jsonLista = (t) => { try { return JSON.parse(t); } catch { return []; } };

const preparados = new WeakMap();
function sql(db) {
  if (!preparados.has(db)) {
    preparados.set(db, {
      ativas: db.prepare("SELECT * FROM contratacoes WHERE status = 'ATIVA' AND origem = 'MANUAL' AND proximo_vencimento IS NOT NULL"),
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
export function gerarCobrancasDevidas(db, agora = new Date()) {
  const q = sql(db);
  const dia = hoje(agora);
  let criadas = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const k of q.ativas.all()) {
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
