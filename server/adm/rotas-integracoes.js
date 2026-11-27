import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { ErroIntegracao, estadoEvolutionGlobal, pedirVerificacao, removerEvolutionGlobal, salvarEvolutionGlobal } from '../lib/evolution-global.js';
import { criarConfirmacao } from './confirmacao.js';
import { protecoesBasicas } from './rotas-auth.js';

// Integrações GLOBAIS da plataforma (O1): por enquanto, a Evolution API. O Super ADM grava endereço + API Key global; a chave é selada
// com a chave pública da plataforma e este processo NÃO consegue lê-la de volta (nenhuma resposta a contém). Gravar e remover exigem
// senha + código; "verificar" só pede ao worker uma chamada real (o resultado aparece no estado). Tudo auditado.
export function criarRotasIntegracoes({ plataforma, sessoes, bloqueio, verificacao, eventos, alertas, origens, ipsPermitidos, relogio = () => new Date(), limites = {}, permitirEvolutionLocal = false }) {
  const router = express.Router();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));
  router.use(sessoes.carregar);
  router.use('/integracoes', sessoes.exigir);
  router.use('/integracoes', rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 120, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  }));
  const { executar, contexto } = criarConfirmacao({
    verificacao, bloqueio, eventos, alertas,
    tratarErro: (e, res) => (e instanceof ErroIntegracao ? (res.status(e.status).json({ erro: e.message }), true) : false),
  });
  const registrar = (req, tipo) => { const c = contexto(req); eventos.registrar({ tipo, rede: c.rede, ua: c.ua }); };

  router.get('/integracoes/evolution', (_req, res) => res.json(estadoEvolutionGlobal(plataforma)));

  router.put('/integracoes/evolution', executar(async (req, res) => {
    const r = salvarEvolutionGlobal(plataforma, { url: req.body?.url, chave: req.body?.chave, agora: relogio(), permitirLocal: permitirEvolutionLocal });
    registrar(req, 'evolution_global_salva');
    return res.json(r);
  }));

  router.post('/integracoes/evolution/verificar', (_req, res) => {
    try { return res.json(pedirVerificacao(plataforma, relogio())); } catch (e) {
      if (e instanceof ErroIntegracao) return res.status(e.status).json({ erro: e.message });
      throw e;
    }
  });

  router.delete('/integracoes/evolution', executar(async (req, res) => {
    const removida = removerEvolutionGlobal(plataforma, relogio());
    if (removida) registrar(req, 'evolution_global_removida');
    return res.json({ removida, ...estadoEvolutionGlobal(plataforma) });
  }));

  return router;
}
