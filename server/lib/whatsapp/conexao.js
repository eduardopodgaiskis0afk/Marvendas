import { assinaturaAtiva, lerAssinatura } from '../assinatura.js';
import { cienciaVigente } from './risco.js';
import { pausaDe } from './saude.js';

// Estado da conexão de WhatsApp da empresa e a GUARDA que todo envio precisa passar (T35 usa `avaliarEnvio` no instante do envio).
const preparados = new WeakMap();
function sql(db) {
  if (!preparados.has(db)) {
    preparados.set(db, {
      ler: db.prepare('SELECT * FROM whatsapp_conexoes WHERE owner_id = ?'),
      criar: db.prepare('INSERT OR IGNORE INTO whatsapp_conexoes (owner_id) VALUES (?)'),
    });
  }
  return preparados.get(db);
}

export function lerConexao(db, dono) {
  const q = sql(db);
  let c = q.ler.get(dono);
  if (!c) { q.criar.run(dono); c = q.ler.get(dono); }
  return c;
}

// Desligar/desconectar: o que estava PENDENTE na fila é cancelado (nunca sai depois, nem quando ligar de novo).
export const cancelarFilaPendente = (db, dono) => Number(db.prepare("UPDATE mensagens_outbox SET estado = 'CANCELADA_INTERRUPTOR', motivo = 'INTERRUPTOR' WHERE owner_id = ? AND estado = 'PENDENTE'").run(dono).changes);

// { ok: true } ou { ok: false, motivo } — motivos: ASSINATURA_INATIVA, PAUSADO, DESLIGADO, DESCONECTADO, SEM_CIENCIA, PROVEDOR_INDISPONIVEL.
// Desligado ou desconectado = ZERO envios. Provedor com risco sem ciência vigente = ZERO envios.
export function avaliarEnvio(db, provedores, dono) {
  if (!assinaturaAtiva(lerAssinatura(db, dono))) return { ok: false, motivo: 'ASSINATURA_INATIVA' }; // assinatura sem acesso: zero envios
  const c = lerConexao(db, dono);
  const provedor = provedores[c.provedor];
  if (!provedor) return { ok: false, motivo: 'PROVEDOR_INDISPONIVEL' };
  if (pausaDe(db, dono)) return { ok: false, motivo: 'PAUSADO' }; // disjuntor aberto (taxa de falha alta): ZERO envios até o admin retomar
  if (c.ligado !== 1) return { ok: false, motivo: 'DESLIGADO' };
  if (c.estado !== 'CONECTADO') return { ok: false, motivo: 'DESCONECTADO' };
  if (provedor.riscoBanimento && !cienciaVigente(c)) return { ok: false, motivo: 'SEM_CIENCIA' };
  return { ok: true, provedor, conexao: c };
}
