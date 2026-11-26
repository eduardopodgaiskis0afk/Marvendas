import crypto from 'node:crypto';
import express from 'express';
import { ErroConta } from '../lib/contas.js';
import { CONVITE_VALIDADE_DIAS, marcarConviteEnviado } from '../lib/ativacao.js';
import { processarRenovacao } from '../lib/renovacao.js';
import { cobrancaDoPedido, criarPedido, processarPagamento, statusPublico } from '../lib/checkout.js';
import { mensagemConvite } from '../lib/email.js';
import { ASSINATURA_CABECALHO } from '../lib/bank/fake.js';

// Checkout público (T17). Sem login. O preço vem do plano no servidor; o pagamento só vale pelo webhook ASSINADO do banco.
export function rotasCheckout(db, plataforma, { banco, limitadores, email, appUrl = 'http://localhost:5173', relogio = () => new Date(), agendar = (t) => setImmediate(t), logger, simulacao = false }) {
  const router = express.Router();
  const limite = [limitadores.checkout]; // obrigatório: sem limitador a rota nem sobe (nunca fica sem limite por esquecimento)
  const base = appUrl.replace(/\/+$/, '');
  const temConta = db.prepare('SELECT 1 FROM usuarios WHERE email = ?');
  const disponivel = (_req, res, next) => (banco ? next() : res.status(503).json({ erro: 'A venda online ainda não está disponível.' }));

  const tratar = (fn) => (req, res, next) => {
    try { return fn(req, res, next); } catch (e) { if (e instanceof ErroConta) return res.status(e.status).json({ erro: e.message }); throw e; }
  };

  const ehRenovacao = plataforma.prepare('SELECT 1 FROM pedidos_renovacao WHERE id_externo = ?');
  function aplicar(evento) {
    if (ehRenovacao.get(evento.idExterno)) return processarRenovacao(plataforma, evento, { agora: relogio() }).resultado;
    const r = processarPagamento(plataforma, evento, { emailJaTemConta: (e) => Boolean(temConta.get(e)), agora: relogio() });
    if (r.resultado === 'pago' && r.convite.token) {
      const c = r.convite;
      agendar(async () => {
        try {
          await email.enviar({ para: c.email, ...mensagemConvite({ nome: c.nome, link: `${base}/#convite/${c.token}`, dias: CONVITE_VALIDADE_DIAS }) });
          marcarConviteEnviado(plataforma, c.id, relogio());
        } catch (e) { logger?.erro('convite_email_falhou', { erro: e }); }
      });
    }
    return r.resultado;
  }

  router.post('/', disponivel, ...limite, tratar((req, res) => {
    const p = criarPedido(plataforma, banco, req.body, relogio());
    return res.status(201).json({ pedido: p.token, pix: { copiaECola: p.copiaECola, valorCentavos: p.valorCentavos }, planoNome: p.planoNome, expiraEm: p.expiraEm });
  }));

  router.get('/pedido/:token', disponivel, (req, res) => {
    const s = statusPublico(plataforma, req.params.token, relogio());
    return s ? res.json(s) : res.status(404).json({ erro: 'Pedido não encontrado.' });
  });

  // Webhook do banco: corpo BRUTO + assinatura. Assinatura inválida = 401 e nada é gravado. Resposta sempre neutra.
  router.post('/webhook', disponivel, (req, res) => {
    let evento;
    try { evento = banco.lerWebhook(req.rawBody, req.get(ASSINATURA_CABECALHO)); } catch { return res.status(401).json({ erro: 'Assinatura inválida.' }); }
    aplicar(evento);
    return res.json({ ok: true });
  });

  // Só em teste/desenvolvimento: faz de conta que o banco avisou o pagamento (passa pela MESMA regra do webhook).
  if (simulacao && typeof banco?.assinar === 'function') {
    router.post('/pedido/:token/simular-pagamento', disponivel, (req, res) => {
      const c = cobrancaDoPedido(plataforma, req.params.token);
      if (!c) return res.status(404).json({ erro: 'Pedido não encontrado.' });
      const valor = Number.isSafeInteger(req.body?.valorCentavos) ? req.body.valorCentavos : c.valorCentavos;
      const eventoId = typeof req.body?.eventoId === 'string' && req.body.eventoId.length >= 4 && req.body.eventoId.length <= 80 ? req.body.eventoId : `sim_${crypto.randomBytes(8).toString('hex')}`;
      aplicar({ eventoId, idExterno: c.idExterno, valorCentavos: valor });
      return res.json({ ok: true });
    });
  }
  return router;
}
