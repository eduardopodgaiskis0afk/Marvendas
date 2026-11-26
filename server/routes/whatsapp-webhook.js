import express from 'express';
import { donoDoWebhook, processarEventoEvolution } from '../lib/whatsapp/webhook.js';

// Recebe os eventos do Evolution (T37). PÚBLICO (quem chama é o servidor do Evolution do comprador): a prova é o token da URL.
// Token desconhecido = 404 neutro. Depois de autenticado responde sempre 200 (o Evolution reenvia em erro; nada a revelar).
export function rotasWhatsappWebhook(db, cripto, { limitadores, relogio = () => new Date(), logger }) {
  const router = express.Router();
  const limite = limitadores?.redefinir ? [limitadores.redefinir] : []; // só falhas contam: chute de token
  router.post('/:token', ...limite, (req, res) => {
    const alvo = donoDoWebhook(db, req.params.token);
    if (!alvo) return res.status(404).json({ erro: 'Não encontrado.' });
    try { processarEventoEvolution(db, cripto, { dono: alvo.owner_id, instancia: alvo.evolution_instancia }, req.body, relogio()); } catch (e) { logger?.erro('webhook_whatsapp_falhou', { erro: e }); }
    return res.json({ ok: true });
  });
  return router;
}
