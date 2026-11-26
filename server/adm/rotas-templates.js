import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { ErroConta } from '../lib/contas.js';
import { FORMATOS_DATA, VARIAVEIS_PERMITIDAS, listarTemplatesSistema, previaTemplateSistema, restaurarTemplateSistema, salvarTemplateSistema } from '../lib/templates-sistema.js';
import { protecoesBasicas } from './rotas-auth.js';

// Textos padrão do sistema vistos pelo Super ADM (T21). Só plataforma.db: são modelos com variáveis, nunca mensagens de clientes.
export function criarRotasTemplates({ plataforma, sessoes, origens, ipsPermitidos, relogio = () => new Date(), limites = {} }) {
  const router = express.Router();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));
  router.use(sessoes.carregar);
  router.use('/textos-padrao', sessoes.exigir);
  router.use('/textos-padrao', rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 120, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  }));
  const tratar = (fn) => (req, res, next) => {
    try { return fn(req, res); } catch (e) { return e instanceof ErroConta ? res.status(e.status).json({ erro: e.message }) : next(e); }
  };

  router.get('/textos-padrao', (_req, res) => res.json({ templates: listarTemplatesSistema(plataforma), variaveis: VARIAVEIS_PERMITIDAS, formatosData: FORMATOS_DATA }));
  router.post('/textos-padrao/previa', tratar((req, res) => res.json(previaTemplateSistema(req.body?.conteudo, req.body?.formatoData))));
  router.put('/textos-padrao/:finalidade', tratar((req, res) => res.json(salvarTemplateSistema(plataforma, { finalidade: req.params.finalidade, conteudo: req.body?.conteudo, versao: req.body?.versao }, relogio()))));
  router.delete('/textos-padrao/:finalidade', tratar((req, res) => res.json(restaurarTemplateSistema(plataforma, req.params.finalidade, relogio()))));
  return router;
}
