import express from 'express';
import { estadoDaPlataforma } from '../lib/estado-plataforma.js';
import { protecoesBasicas } from './rotas-auth.js';

// O7: estado da plataforma para o Super ADM — só metadados e números por conta (veja lib/estado-plataforma.js). Somente leitura.
export function criarRotasEstado({ plataforma, sessoes, origens, ipsPermitidos, relogio = () => new Date() }) {
  const router = express.Router();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));
  router.use(sessoes.carregar);
  router.use('/estado', sessoes.exigir);
  router.get('/estado', (_req, res) => res.json(estadoDaPlataforma(plataforma, relogio())));
  return router;
}
