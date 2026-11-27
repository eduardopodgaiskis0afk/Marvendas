import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { estadoDaEmpresa } from '../lib/estado-sistema.js';

// O7: estado REAL do sistema da empresa (banco, WhatsApp, automação, pagamento, mensagens) e as pendências de configuração.
// Só o admin. Nada de conteúdo: só situações e contadores.
export function rotasEstado(db, sessoes, { provedores, cofre, bloqueio, automaticoDisponivel = false, relogio = () => new Date() }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('config:gerenciar'));
  router.get('/', (req, res) => res.json(estadoDaEmpresa(db, { dono: req.usuario.contaId, agora: relogio(), provedores, cofre, bloqueio, automaticoDisponivel })));
  return router;
}
