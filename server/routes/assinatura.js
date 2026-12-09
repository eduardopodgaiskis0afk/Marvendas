import express from 'express';
import { ErroConta } from '../lib/contas.js';
import crypto from 'node:crypto';
import { criarRenovacao, processarRenovacao, historicoDaConta, pedidoDaConta } from '../lib/renovacao.js';
import { planosDaVitrine } from '../lib/planos-sistema.js';
import { ErroProvedor, cpfValido } from '../lib/bank/misticpay.js';
import { exigirPermissao } from '../permissoes.js';

// Renovação pelo próprio comprador (T22): só o admin da conta, só a PRÓPRIA conta (o id vem da sessão, nunca da URL).
// Fica liberada mesmo com a assinatura vencida (é o caminho para voltar). A conta de uso próprio (ponte) não renova por aqui.
export function rotasAssinatura(plataforma, sessoes, { banco, limitadores, relogio = () => new Date(), simulacao = false }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('assinatura:gerenciar'));
  router.use((req, res, next) => (req.usuario.origem === 'ponte' ? res.status(403).json({ erro: 'Esta conta não usa renovação.' }) : next()));
  const disponivel = (_req, res, next) => (banco ? next() : res.status(503).json({ erro: 'A renovação online ainda não está disponível.' }));
  const tratar = (fn) => async (req, res, next) => {
    try { return await fn(req, res); } catch (e) {
      if (e instanceof ErroConta) return res.status(e.status).json({ erro: e.message });
      if (e instanceof ErroProvedor) return res.status(502).json({ erro: e.message });
      return next(e);
    }
  };
  const limite = [limitadores.checkout]; // obrigatório: sem limitador a rota nem sobe (nunca fica sem limite por esquecimento)

  router.get('/', (req, res) => {
    const c = plataforma.prepare('SELECT plano_nome, valor_centavos, duracao_dias, vence_em FROM contas WHERE id = ?').get(req.usuario.contaId);
    return res.json({
      conta: c ? { planoNome: c.plano_nome, valorCentavos: c.valor_centavos, duracaoDias: c.duracao_dias, venceEm: c.vence_em } : null,
      planos: planosDaVitrine(plataforma).filter((p) => p.precoCentavos > 0),
      historico: historicoDaConta(plataforma, req.usuario.contaId),
      online: Boolean(banco),
    });
  });

  router.post('/renovar', disponivel, ...limite, tratar(async (req, res) => {
    // provedor que exige CPF (MisticPay): vai só para o provedor, não é gravado
    const pagador = { nome: req.usuario.nome, cpf: cpfValido(req.body?.cpf) };
    const r = await criarRenovacao(plataforma, banco, req.usuario.contaId, req.body?.planoId, relogio(), { pagador });
    return res.status(r.repetido ? 200 : 201).json({ pedido: { id: r.id, planoNome: r.planoNome, valorCentavos: r.valorCentavos, expiraEm: r.expiraEm }, pix: { copiaECola: r.copiaECola, valorCentavos: r.valorCentavos } });
  }));

  router.get('/pedidos/:id', (req, res) => {
    const p = pedidoDaConta(plataforma, req.usuario.contaId, Number(req.params.id), relogio());
    return p ? res.json({ estado: p.estado, venceEmDepois: p.venceEmDepois }) : res.status(404).json({ erro: 'Pedido não encontrado.' });
  });
  // Só em teste/desenvolvimento: o "banco" avisa o pagamento (mesma regra do webhook).
  if (simulacao && typeof banco?.assinar === 'function') {
    router.post('/pedidos/:id/simular-pagamento', (req, res) => {
      const id = Number(req.params.id);
      const p = Number.isSafeInteger(id) ? plataforma.prepare('SELECT id_externo, preco_centavos FROM pedidos_renovacao WHERE id = ? AND conta_id = ?').get(id, req.usuario.contaId) : null;
      if (!p) return res.status(404).json({ erro: 'Pedido não encontrado.' });
      const valor = Number.isSafeInteger(req.body?.valorCentavos) ? req.body.valorCentavos : p.preco_centavos;
      const eventoId = typeof req.body?.eventoId === 'string' && req.body.eventoId.length >= 4 && req.body.eventoId.length <= 80 ? req.body.eventoId : `sim_${crypto.randomBytes(8).toString('hex')}`;
      return res.json({ resultado: processarRenovacao(plataforma, { eventoId, idExterno: p.id_externo, valorCentavos: valor }, { agora: relogio() }).resultado });
    });
  }
  return router;
}
