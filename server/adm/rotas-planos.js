import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { ErroConta } from '../lib/contas.js';
import { MAX_PLANOS, criarPlano, editarPlano, excluirPlano, listarPlanos } from '../lib/planos-sistema.js';
import { protecoesBasicas } from './rotas-auth.js';

// Planos do SISTEMA vistos pelo Super ADM (T15): criar, editar, ativar/desativar, escolher o que vai para a vitrine. Só
// plataforma.db. Exige sessão do Super ADM e Origin válido (como as demais configurações); cada mudança é auditada e a edição usa
// a versão que a tela vê (duas abas não se sobrescrevem). Plano inativo some da vitrine, mas nada é apagado.
export function criarRotasPlanos({ plataforma, sessoes, origens, ipsPermitidos, relogio = () => new Date(), limites = {} }) {
  const router = express.Router();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));
  router.use(sessoes.carregar);
  router.use('/planos', sessoes.exigir);
  router.use('/planos', rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 120, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  }));

  const tratar = (fn) => (req, res, next) => {
    try { return fn(req, res); } catch (e) {
      if (e instanceof ErroConta) return res.status(e.status).json({ erro: e.message, ...(e.atual && { plano: e.atual }) });
      return next(e);
    }
  };
  const idDe = (req) => { const id = Number(req.params.id); if (!Number.isInteger(id) || id <= 0) throw new ErroConta('Plano não encontrado.', 404); return id; };

  router.get('/planos', (_req, res) => res.json({ planos: listarPlanos(plataforma), maximo: MAX_PLANOS }));
  router.post('/planos', tratar((req, res) => res.status(201).json(criarPlano(plataforma, req.body, relogio()))));
  router.put('/planos/:id', tratar((req, res) => res.json(editarPlano(plataforma, idDe(req), req.body, relogio()))));
  router.delete('/planos/:id', tratar((req, res) => { excluirPlano(plataforma, idDe(req), req.body, relogio()); return res.status(204).end(); }));

  return router;
}
