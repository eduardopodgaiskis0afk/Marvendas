import express from 'express';
import { cancelarTrocaPorToken } from '../lib/troca-email.js';

// Cancelamento de uma troca de e-mail de login pelo link enviado ao e-mail ANTIGO (T-endurecimento). PÚBLICO (o link é a prova).
// Resposta neutra: link inválido, usado ou de troca já aplicada dão a mesma mensagem.
export const MSG_CANCELAR_INVALIDO = 'Este link é inválido ou a troca já foi resolvida.';
export function rotasTrocaEmail(plataforma, { limitadores, relogio = () => new Date() }) {
  const router = express.Router();
  const limite = limitadores?.redefinir ? [limitadores.redefinir] : [];
  router.post('/cancelar', ...limite, (req, res) => {
    const ok = cancelarTrocaPorToken(plataforma, req.body?.token, relogio());
    return ok ? res.json({ ok: true }) : res.status(400).json({ erro: MSG_CANCELAR_INVALIDO });
  });
  return router;
}
