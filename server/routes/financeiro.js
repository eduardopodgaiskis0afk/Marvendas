import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { calcularRelatorio, intervaloDoPeriodo } from '../services/financeiro.js';

// Relatório financeiro (U9). Dinheiro: só quem tem `financeiro:ler` (admin). O dono vem da sessão, nunca da consulta.
const ID = /^[1-9]\d{0,14}$/;

export function rotasFinanceiro(db, sessoes, { relogio = () => new Date() } = {}) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  const planoDaConta = db.prepare('SELECT id FROM produtos WHERE id = ? AND owner_id = ?');
  const clienteDaConta = db.prepare('SELECT id FROM clientes WHERE id = ? AND owner_id = ?'); // removido também: o histórico continua consultável

  router.get('/relatorio', exigirPermissao('financeiro:ler'), (req, res) => {
    const { periodo, data, de, ate, produtoId, clienteId } = req.query;
    for (const v of [periodo, data, de, ate, produtoId, clienteId]) if (v !== undefined && typeof v !== 'string') return res.status(400).json({ erro: 'Parâmetro inválido.' });
    const intervalo = intervaloDoPeriodo({ periodo, data, de, ate }, relogio());
    if (intervalo.erro) return res.status(400).json({ erro: intervalo.erro });
    const dono = req.usuario.contaId;
    let produto = null;
    let cliente = null;
    if (produtoId !== undefined) {
      if (!ID.test(produtoId) || !planoDaConta.get(Number(produtoId), dono)) return res.status(400).json({ erro: 'Plano não encontrado.' });
      produto = Number(produtoId);
    }
    if (clienteId !== undefined) {
      if (!ID.test(clienteId) || !clienteDaConta.get(Number(clienteId), dono)) return res.status(400).json({ erro: 'Cliente não encontrado.' });
      cliente = Number(clienteId);
    }
    return res.json(calcularRelatorio(db, { contaId: dono, intervalo, produtoId: produto, clienteId: cliente }));
  });

  return router;
}
