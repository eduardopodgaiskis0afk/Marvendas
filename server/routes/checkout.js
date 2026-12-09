import crypto from 'node:crypto';
import express from 'express';
import { ErroConta } from '../lib/contas.js';
import { CONVITE_VALIDADE_DIAS, marcarConviteEnviado } from '../lib/ativacao.js';
import { processarRenovacao } from '../lib/renovacao.js';
import { cobrancaDoPedido, confirmarPorConsulta, criarPedido, processarPagamento, statusPublico } from '../lib/checkout.js';
import { ErroProvedor } from '../lib/bank/misticpay.js';
import { mensagemConvite } from '../lib/email.js';
import { ASSINATURA_CABECALHO } from '../lib/bank/fake.js';
import { exigirPermissao } from '../permissoes.js';

// Checkout (T17). Criar o pedido exige sessão válida e a permissão de gerenciar a assinatura; consultar o pedido (token) e o webhook assinado do banco
// continuam sem sessão. O preço vem do plano no servidor; o pagamento só vale pelo webhook ASSINADO do banco.
export function rotasCheckout(db, plataforma, sessoes, { banco, limitadores, email, appUrl = 'http://localhost:5173', relogio = () => new Date(), agendar = (t) => setImmediate(t), logger, simulacao = false }) {
  const router = express.Router();
  const limite = [limitadores.checkout]; // obrigatório: sem limitador a rota nem sobe (nunca fica sem limite por esquecimento)
  const base = appUrl.replace(/\/+$/, '');
  const temConta = db.prepare('SELECT 1 FROM usuarios WHERE email = ?');
  const disponivel = (_req, res, next) => (banco ? next() : res.status(503).json({ erro: 'A venda online ainda não está disponível.' }));

  // Erros esperados viram resposta limpa; erro do provedor vira 502 com mensagem neutra (o código vai só para o log, sem dado pessoal).
  const tratar = (fn) => async (req, res, next) => {
    try { return await fn(req, res, next); } catch (e) {
      if (e instanceof ErroConta) return res.status(e.status).json({ erro: e.message });
      if (e instanceof ErroProvedor) { logger?.erro('provedor_pagamento_falhou', { codigo: e.codigo, status: e.status, detalhe: e.detalhe }); return res.status(502).json({ erro: e.message }); }
      return next(e);
    }
  };
  const emVoo = new Set(); // chaves de pedido em andamento neste processo (o 2º clique chega antes de o 1º terminar)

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

  router.post('/', sessoes.exigirLogin, exigirPermissao('assinatura:gerenciar'), disponivel, ...limite, tratar(async (req, res) => {
    const chave = typeof req.body?.chave === 'string' ? req.body.chave : null;
    if (chave && emVoo.has(chave)) return res.status(409).json({ erro: 'Este pedido já está sendo criado. Aguarde.' });
    if (chave) emVoo.add(chave);
    try {
      const p = await criarPedido(plataforma, banco, req.body, relogio());
      return res.status(201).json({ pedido: p.token, pix: { copiaECola: p.copiaECola, qrCodeBase64: p.qrCodeBase64, valorCentavos: p.valorCentavos }, planoNome: p.planoNome, expiraEm: p.expiraEm });
    } finally { if (chave) emVoo.delete(chave); }
  }));

  // Acompanhar o pedido: com provedor que confirma por consulta, o servidor pergunta ao provedor (no máximo a cada 5 s por pedido).
  router.get('/pedido/:token', disponivel, tratar(async (req, res) => {
    if (banco.confirmaPorConsulta) {
      const c = cobrancaDoPedido(plataforma, req.params.token);
      if (c) { try { await confirmarPorConsulta(plataforma, banco, c.idExterno, aplicar, relogio()); } catch (e) { if (!(e instanceof ErroProvedor)) throw e; logger?.erro('consulta_pagamento_falhou', { codigo: e.codigo, status: e.status, detalhe: e.detalhe }); } }
    }
    const s = statusPublico(plataforma, req.params.token, relogio());
    return s ? res.json(s) : res.status(404).json({ erro: 'Pedido não encontrado.' });
  }));

  // Webhook do banco: corpo BRUTO + assinatura. Assinatura inválida = 401 e nada é gravado. Resposta sempre neutra.
  router.post('/webhook', disponivel, async (req, res) => {
    // Provedor sem webhook assinado (MisticPay): o corpo só diz QUAL cobrança consultar; quem confirma é a consulta autenticada.
    if (banco.confirmaPorConsulta) {
      const id = banco.idDoWebhook(req.body);
      if (id) { try { await confirmarPorConsulta(plataforma, banco, id, aplicar, relogio(), { forcar: true }); } catch (e) { if (!(e instanceof ErroProvedor)) throw e; logger?.erro('consulta_pagamento_falhou', { codigo: e.codigo, status: e.status, detalhe: e.detalhe }); return res.status(502).json({ ok: false }); } }
      return res.json({ ok: true });
    }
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
