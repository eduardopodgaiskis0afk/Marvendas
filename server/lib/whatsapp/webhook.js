import crypto from 'node:crypto';
import { cancelarFilaPendente } from './conexao.js';
import { registrarRespostaRecebida } from './opt-out.js';

// Webhook do Evolution (T37). A autenticação é o TOKEN na URL (256 bits; só o hash fica no banco). O Evolution não assina os eventos,
// então o token é o segredo compartilhado: guardado em hash, comparado em tempo constante pelo próprio índice (busca por hash) e
// trocável a qualquer momento. Tudo é idempotente (o Evolution reenvia). Nada do conteúdo é guardado: texto recebido só serve para
// reconhecer "PARAR"; status vira só data de entrega/leitura.
export const novoTokenWebhook = () => crypto.randomBytes(32).toString('base64url');
export const hashDoWebhook = (t) => crypto.createHash('sha256').update(t).digest('hex');
export const FORMATO_TOKEN_WEBHOOK = /^[A-Za-z0-9_-]{43}$/;

export function donoDoWebhook(db, token) {
  if (typeof token !== 'string' || !FORMATO_TOKEN_WEBHOOK.test(token)) return null;
  return db.prepare('SELECT owner_id, evolution_instancia FROM whatsapp_conexoes WHERE webhook_hash = ?').get(hashDoWebhook(token)) ?? null;
}

const evento = (e) => (typeof e === 'string' ? e.toLowerCase().replace(/_/g, '.') : '');
const lista = (d) => (Array.isArray(d) ? d.slice(0, 20) : d && typeof d === 'object' ? [d] : []);
const numeroDoJid = (jid) => (typeof jid === 'string' && /^\d{10,15}@s\.whatsapp\.net$/.test(jid) ? `+${jid.split('@')[0]}` : null);
const textoDe = (m) => (typeof m?.conversation === 'string' ? m.conversation : typeof m?.extendedTextMessage?.text === 'string' ? m.extendedTextMessage.text : '');

export function processarEventoEvolution(db, cripto, { dono, instancia }, corpo, agora = new Date()) {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) return { tratado: 'IGNORADO' };
  // defesa extra: o evento tem que ser da instância configurada (se ele disser qual é)
  if (typeof corpo.instance === 'string' && instancia && corpo.instance !== instancia) return { tratado: 'INSTANCIA_DIFERENTE' };
  const tipo = evento(corpo.event);
  const em = agora.toISOString();

  if (tipo === 'messages.upsert') {
    let optOuts = 0;
    for (const d of lista(corpo.data)) {
      if (d?.key?.fromMe === true) continue;
      const de = numeroDoJid(d?.key?.remoteJid);
      if (!de) continue; // grupos, listas e identificadores sem número não contam
      const r = registrarRespostaRecebida(db, cripto, { dono, de, texto: textoDe(d.message), agora });
      optOuts += r.afetados;
    }
    return { tratado: 'MENSAGEM', optOuts };
  }

  if (tipo === 'messages.update') {
    let atualizadas = 0;
    for (const d of lista(corpo.data)) {
      const id = d?.keyId ?? d?.key?.id ?? d?.messageId;
      const status = typeof d?.status === 'string' ? d.status.toUpperCase() : '';
      if (typeof id !== 'string' || id.length === 0 || id.length > 100) continue;
      if (status === 'READ' || status === 'PLAYED') {
        atualizadas += Number(db.prepare('UPDATE mensagens_outbox SET lida_em = COALESCE(lida_em, ?), entregue_em = COALESCE(entregue_em, ?) WHERE owner_id = ? AND provedor_id = ? AND lida_em IS NULL').run(em, em, dono, id).changes);
      } else if (status === 'DELIVERY_ACK') {
        atualizadas += Number(db.prepare('UPDATE mensagens_outbox SET entregue_em = ? WHERE owner_id = ? AND provedor_id = ? AND entregue_em IS NULL').run(em, dono, id).changes);
      }
    }
    return { tratado: 'STATUS', atualizadas };
  }

  if (tipo === 'connection.update') {
    const estado = corpo.data?.state;
    if (estado === 'open') {
      db.prepare("UPDATE whatsapp_conexoes SET estado = 'CONECTADO', atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ? AND estado <> 'CONECTADO'").run(dono);
      return { tratado: 'CONECTADO' };
    }
    if (estado === 'close') {
      // caiu: nada sai até reconectar (e o que estava reservado não sai depois)
      db.prepare("UPDATE whatsapp_conexoes SET queda_em = CASE WHEN estado = 'CONECTADO' THEN ? ELSE queda_em END, estado = 'DESCONECTADO', ligado = 0, atualizado_em = CURRENT_TIMESTAMP WHERE owner_id = ?").run(em, dono);
      cancelarFilaPendente(db, dono);
      return { tratado: 'DESCONECTADO' };
    }
    return { tratado: 'CONEXAO_OUTRO_ESTADO' };
  }
  return { tratado: 'IGNORADO' };
}
