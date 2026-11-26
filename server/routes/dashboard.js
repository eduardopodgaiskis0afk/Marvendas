import express from 'express';
import { pode, exigirPermissao } from '../permissoes.js';
import { TIPOS_LISTA, calcularDashboard, listarDashboard } from '../services/metricas.js';

// Dashboard da conta. Contadores para quem pode ver o painel; dinheiro (financeiro, semana, transações) só para quem
// tem permissão financeira: o operador recebe esses campos como null (o servidor decide, não a tela).
export function rotasDashboard(db, sessoes, { relogio = () => new Date(), cripto } = {}) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  router.get('/', exigirPermissao('dashboard:ler'), (req, res) => {
    res.json(calcularDashboard(db, { contaId: req.usuario.contaId, agora: relogio(), comFinanceiro: pode(req.usuario.papel, 'financeiro:ler') }));
  });

  // Listas dos cartões (U2): as mesmas definições dos contadores. Dinheiro só para quem tem permissão financeira.
  router.get('/lista', exigirPermissao('dashboard:ler'), (req, res) => {
    const tipo = req.query.tipo;
    if (typeof tipo !== 'string' || !TIPOS_LISTA.includes(tipo)) return res.status(400).json({ erro: `Informe o tipo: ${TIPOS_LISTA.join(', ')}.` });
    return res.json(listarDashboard(db, { contaId: req.usuario.contaId, tipo, agora: relogio(), comFinanceiro: pode(req.usuario.papel, 'financeiro:ler'), cripto }));
  });

  return router;
}
