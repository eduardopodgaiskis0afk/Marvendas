import { hashContato } from '../protecao-dados.js';
import { normalizarContato } from '../contato.js';

// Opt-out permanente por resposta do cliente (T36). O texto recebido NUNCA é guardado. Só a mensagem INTEIRA igual a uma palavra
// de saída conta ("não vou parar de pagar" não é opt-out). O destinatário é achado pelo hash do contato DA EMPRESA (outra empresa
// com o mesmo número não é afetada). Depois de marcado, só o admin reverte (manual): o sistema nunca "reativa" sozinho.
const PALAVRAS = new Set(['PARAR', 'SAIR', 'STOP', 'CANCELAR', 'DESCADASTRAR', 'NAO QUERO RECEBER', 'NAO ENVIE MAIS', 'REMOVER']);
const semAcento = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '');
export const normalizarResposta = (t) => (typeof t === 'string' ? semAcento(t).toUpperCase().replace(/[^A-Z\s]/g, ' ').replace(/\s+/g, ' ').trim() : '');
export const ehPedidoDeSaida = (t) => typeof t === 'string' && t.length <= 200 && PALAVRAS.has(normalizarResposta(t));

// Devolve { optOut: boolean, afetados: n }. `de` = número de quem respondeu (qualquer formato brasileiro comum).
export function registrarRespostaRecebida(db, cripto, { dono, de, texto, agora = new Date() }) {
  if (!ehPedidoDeSaida(texto)) return { optOut: false, afetados: 0 };
  const n = normalizarContato(de);
  if (!n.valor || !n.valor.startsWith('+')) return { optOut: false, afetados: 0 };
  const alvos = db.prepare('SELECT id FROM clientes WHERE owner_id = ? AND contato_hash = ? AND excluido_em IS NULL AND anonimizado_em IS NULL').all(dono, hashContato(cripto, n.valor, dono));
  let afetados = 0;
  for (const a of alvos) {
    const r = db.prepare("UPDATE clientes SET opt_out_whatsapp = 1, opt_out_em = ?, opt_out_origem = 'RESPOSTA' WHERE id = ? AND owner_id = ? AND opt_out_whatsapp = 0").run(agora.toISOString(), a.id, dono);
    afetados += Number(r.changes);
    // o que estava reservado para este cliente não sai mais
    db.prepare("UPDATE mensagens_outbox SET estado = 'CANCELADA_INTERRUPTOR', motivo = 'OPT_OUT' WHERE cliente_id = ? AND owner_id = ? AND estado = 'PENDENTE'").run(a.id, dono);
  }
  return { optOut: true, afetados };
}
