import crypto from 'node:crypto';
import { FORMATO_TOKEN_WEBHOOK, hashDoWebhook } from './webhook.js';
import { registrarRespostaRecebida } from './opt-out.js';

// Webhook da API oficial da Meta (W3). Duas provas, nesta ordem:
//  1. o TOKEN na URL (256 bits; só o hash fica no banco) diz de qual empresa é o evento — token desconhecido = 404 neutro;
//  2. a ASSINATURA `X-Hub-Signature-256` (HMAC-SHA256 do corpo BRUTO com o segredo do app, que fica no cofre) prova que veio da Meta.
//     Sem assinatura válida nada é processado nem registrado.
// O mesmo token serve de "token de verificação" do GET (hub.challenge) que a Meta faz ao cadastrar a URL.
// Tudo é idempotente (a Meta reenvia). Nada do conteúdo é guardado: texto recebido só serve para reconhecer "PARAR"; status vira só
// data de entrega/leitura. O evento precisa ser do número (phone_number_id) configurado para a empresa.
export function donoDoWebhookMeta(db, token) {
  if (typeof token !== 'string' || !FORMATO_TOKEN_WEBHOOK.test(token)) return null;
  return db.prepare('SELECT owner_id, meta_phone_number_id, meta_webhook_hash FROM whatsapp_conexoes WHERE meta_webhook_hash = ?').get(hashDoWebhook(token)) ?? null;
}

// Confere "sha256=<hex>" contra o HMAC do corpo bruto, em tempo constante.
export function assinaturaValida(corpoBruto, cabecalho, segredo) {
  if (!Buffer.isBuffer(corpoBruto) || typeof segredo !== 'string' || segredo === '') return false;
  const m = /^sha256=([0-9a-f]{64})$/.exec(typeof cabecalho === 'string' ? cabecalho : '');
  if (!m) return false;
  const esperado = crypto.createHmac('sha256', segredo).update(corpoBruto).digest();
  return crypto.timingSafeEqual(esperado, Buffer.from(m[1], 'hex'));
}

const lista = (d, max) => (Array.isArray(d) ? d.slice(0, max) : []);
const objeto = (o) => (o !== null && typeof o === 'object' && !Array.isArray(o) ? o : null);

export function processarEventoMeta(db, cripto, { dono, phoneNumberId }, corpo, agora = new Date()) {
  if (!objeto(corpo) || corpo.object !== 'whatsapp_business_account') return { tratado: 'IGNORADO' };
  const em = agora.toISOString();
  const r = { tratado: 'OK', atualizadas: 0, optOuts: 0 };
  for (const entrada of lista(corpo.entry, 10)) {
    for (const mudanca of lista(objeto(entrada)?.changes, 20)) {
      const valor = objeto(mudanca)?.value;
      if (mudanca?.field !== 'messages' || !objeto(valor)) continue;
      if (valor.metadata?.phone_number_id !== phoneNumberId) continue; // evento de outro número: não é desta empresa

      for (const s of lista(valor.statuses, 50)) {
        const id = s?.id;
        if (typeof id !== 'string' || id.length === 0 || id.length > 100) continue;
        if (s.status === 'read') {
          r.atualizadas += Number(db.prepare('UPDATE mensagens_outbox SET lida_em = COALESCE(lida_em, ?), entregue_em = COALESCE(entregue_em, ?) WHERE owner_id = ? AND provedor_id = ? AND lida_em IS NULL').run(em, em, dono, id).changes);
        } else if (s.status === 'delivered') {
          r.atualizadas += Number(db.prepare('UPDATE mensagens_outbox SET entregue_em = ? WHERE owner_id = ? AND provedor_id = ? AND entregue_em IS NULL').run(em, dono, id).changes);
        }
      }

      for (const m of lista(valor.messages, 50)) {
        if (m?.type !== 'text' || typeof m.from !== 'string' || !/^\d{10,15}$/.test(m.from)) continue;
        const texto = typeof m.text?.body === 'string' ? m.text.body : '';
        r.optOuts += registrarRespostaRecebida(db, cripto, { dono, de: `+${m.from}`, texto, agora }).afetados;
      }
    }
  }
  return r;
}
