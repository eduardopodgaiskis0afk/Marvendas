import crypto from 'node:crypto';
import express from 'express';
import { donoDoWebhookMeta, assinaturaValida, processarEventoMeta } from '../lib/whatsapp/meta-webhook.js';
import { hashDoWebhook } from '../lib/whatsapp/webhook.js';

// Webhook da API oficial da Meta (W3). PÚBLICO: quem chama é a Meta. Token desconhecido = 404 neutro; token certo mas assinatura
// inválida = 401 e NADA é processado. O GET responde ao desafio de verificação (hub.challenge) da Meta.
export function rotasMetaWebhook(db, cripto, { cofre, limitadores, relogio = () => new Date(), logger }) {
  const router = express.Router();
  const limite = limitadores?.redefinir ? [limitadores.redefinir] : []; // só falhas contam: chute de token/assinatura
  const registrarEvento = db.prepare('UPDATE whatsapp_conexoes SET meta_ultimo_evento_em = ? WHERE owner_id = ?');

  router.get('/:token', ...limite, (req, res) => {
    const alvo = donoDoWebhookMeta(db, req.params.token);
    if (!alvo) return res.status(404).json({ erro: 'Não encontrado.' });
    const verificacao = req.query['hub.verify_token'];
    const desafio = req.query['hub.challenge'];
    const iguais = typeof verificacao === 'string' && crypto.timingSafeEqual(Buffer.from(hashDoWebhook(verificacao)), Buffer.from(alvo.meta_webhook_hash));
    if (req.query['hub.mode'] !== 'subscribe' || !iguais) return res.status(403).json({ erro: 'Verificação recusada.' });
    if (typeof desafio !== 'string' || !/^[A-Za-z0-9_.-]{1,200}$/.test(desafio)) return res.status(400).json({ erro: 'Desafio inválido.' });
    res.set('Content-Type', 'text/plain; charset=utf-8');
    return res.send(desafio);
  });

  router.post('/:token', ...limite, async (req, res) => {
    const alvo = donoDoWebhookMeta(db, req.params.token);
    if (!alvo) return res.status(404).json({ erro: 'Não encontrado.' });
    const valida = await cofre?.usar(alvo.owner_id, 'meta_segredo_app', (segredo) => assinaturaValida(req.rawBody, req.get('X-Hub-Signature-256'), segredo)) ?? null;
    if (valida !== true) return res.status(401).json({ erro: 'Assinatura inválida.' });
    try {
      processarEventoMeta(db, cripto, { dono: alvo.owner_id, phoneNumberId: alvo.meta_phone_number_id }, req.body, relogio());
      registrarEvento.run(relogio().toISOString(), alvo.owner_id);
    } catch (e) { logger?.erro('webhook_meta_falhou', { erro: e }); }
    return res.json({ ok: true });
  });
  return router;
}
