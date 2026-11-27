import express from 'express';
import { donoDoWebhookSistema, processarEventoSistema } from '../lib/whatsapp/webhook.js';
import { CABECALHO_WEBHOOK } from '../lib/whatsapp/evolution-sistema.js';

// O2: eventos da instância criada pelo sistema na Evolution global. PÚBLICO (quem chama é a Evolution): a prova é o segredo no
// cabeçalho. Falhou = 404 neutro (só falhas contam no limite). Autenticado = sempre 200 (a Evolution reenvia em erro). O corpo
// nunca é logado nem guardado (ele pode trazer o token da instância e o texto das mensagens).
export function rotasWhatsappSistemaWebhook(db, cripto, { limitadores, relogio = () => new Date(), logger }) {
  const router = express.Router();
  const limite = limitadores?.redefinir ? [limitadores.redefinir] : [];
  router.post('/:instancia', ...limite, (req, res) => {
    const alvo = donoDoWebhookSistema(db, req.params.instancia, req.get(CABECALHO_WEBHOOK));
    if (!alvo) return res.status(404).json({ erro: 'Não encontrado.' });
    try { processarEventoSistema(db, cripto, { dono: alvo.owner_id, instancia: req.params.instancia, ativo: alvo.ativo }, req.body, relogio()); } catch (e) { logger?.erro('webhook_whatsapp_sistema_falhou', { erro: e }); }
    return res.json({ ok: true });
  });
  return router;
}
