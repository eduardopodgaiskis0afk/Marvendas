import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { ErroPagamento } from '../lib/pagamento-empresa.js';
const FORMATO_TOKEN_WEBHOOK = /^[a-f0-9]{32}$/; // lib/config-conta.js: novoTokenWebhook

// O5: página PÚBLICA de pagamento (/p/:token, quem abre é o cliente final, sem login) e o webhook do banco da empresa.
// A página mostra só o necessário para pagar: nome da empresa, primeiro nome do cliente, serviço, valor, vencimento e o Pix.
// Nunca o contato, o nome completo ou outra cobrança. Token desconhecido = 404 neutro (e conta no limite de falhas).
export function rotasPaginaPagamento(pagamento, { limitadores }) {
  const router = express.Router();
  const falhas = limitadores?.redefinir ? [limitadores.redefinir] : [];
  const gerar = rateLimit({ windowMs: 10 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, handler: (_q, res) => res.status(429).json({ erro: 'Muitas tentativas. Aguarde alguns minutos.' }) });
  router.use((_req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); res.set('Referrer-Policy', 'no-referrer'); next(); });

  router.get('/:token', ...falhas, (req, res) => {
    const p = pagamento.pagina(req.params.token);
    if (!p) return res.status(404).json({ erro: 'Link de pagamento não encontrado.' });
    return res.json(p);
  });

  router.post('/:token/pix', ...falhas, gerar, async (req, res) => {
    try { return res.json({ pix: await pagamento.gerarPix(req.params.token) }); } catch (e) {
      if (e instanceof ErroPagamento) return res.status(e.status).json({ erro: e.message, codigo: e.codigo });
      throw e;
    }
  });
  return router;
}

// Webhook do banco da EMPRESA: a URL leva o token da empresa (Configurações › Pagamento); a autenticação do evento é conferida pelo
// adaptador do banco. Sem adaptador (documentação do banco ainda não recebida): 503, nada é processado.
export function rotasWebhookPagamento(db, pagamento, { limitadores, logger }) {
  const router = express.Router();
  const falhas = limitadores?.redefinir ? [limitadores.redefinir] : [];
  const dono = db.prepare('SELECT owner_id FROM config_conta WHERE webhook_token = ?');
  router.post('/:token', ...falhas, async (req, res) => {
    const t = req.params.token;
    const l = typeof t === 'string' && FORMATO_TOKEN_WEBHOOK.test(t) ? dono.get(t) : null;
    if (!l) return res.status(404).json({ erro: 'Não encontrado.' });
    try {
      const r = await pagamento.receberEvento({ dono: l.owner_id, corpoBruto: req.rawBody ?? Buffer.alloc(0), cabecalhos: req.headers });
      return res.json({ ok: true, tratado: r.tratado });
    } catch (e) {
      if (e instanceof ErroPagamento) return res.status(e.status).json({ erro: e.message });
      logger?.erro('webhook_pagamento_falhou', { erro: e });
      return res.status(500).json({ erro: 'Erro interno.' });
    }
  });
  return router;
}
