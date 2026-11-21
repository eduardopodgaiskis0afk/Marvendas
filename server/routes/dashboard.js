import express from 'express';
import { pode, exigirPermissao } from '../permissoes.js';
import { calcularDashboard } from '../services/metricas.js';

// Dashboard da conta. Contadores para quem pode ver o painel; dinheiro (financeiro, semana, transações) só para quem
// tem permissão financeira: o operador recebe esses campos como null (o servidor decide, não a tela).
export function rotasDashboard(db, sessoes, { relogio = () => new Date() } = {}) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  router.get('/', exigirPermissao('dashboard:ler'), (req, res) => {
    res.json(calcularDashboard(db, { contaId: req.usuario.contaId, agora: relogio(), comFinanceiro: pode(req.usuario.papel, 'financeiro:ler') }));
  });

  return router;
}
