import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { ErroBloqueio, bloquearConta, controleWhatsapp, definirPausaGlobal, desbloquearConta } from '../lib/whatsapp-bloqueio.js';
import { criarConfirmacao } from './confirmacao.js';
import { protecoesBasicas } from './rotas-auth.js';

// O3: controle de EMERGÊNCIA do WhatsApp pelo Super ADM. Bloquear o WhatsApp de uma conta (zero envios + o worker desconecta o
// número) e a pausa GERAL (nenhuma conta envia). Sem acesso a conteúdo: este processo nem tem os dados das empresas. Toda mudança
// exige senha + código e motivo, e vai para o audit_log e para os eventos do Super ADM.
export function criarRotasWhatsappControle({ plataforma, sessoes, bloqueio, verificacao, eventos, alertas, origens, ipsPermitidos, relogio = () => new Date(), limites = {} }) {
  const router = express.Router();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));
  router.use(sessoes.carregar);
  router.use('/whatsapp-controle', sessoes.exigir);
  router.use('/whatsapp-controle', rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 120, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  }));
  const { executar, contexto } = criarConfirmacao({
    verificacao, bloqueio, eventos, alertas,
    tratarErro: (e, res) => (e instanceof ErroBloqueio ? (res.status(e.status).json({ erro: e.message }), true) : false),
  });
  const registrar = (req, tipo, detalhe) => { const c = contexto(req); eventos.registrar({ tipo, rede: c.rede, ua: c.ua, detalhe }); };
  const idDaConta = (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new ErroBloqueio('Conta inválida.');
    return id;
  };

  router.get('/whatsapp-controle', (_req, res) => res.json(controleWhatsapp(plataforma)));

  router.post('/whatsapp-controle/contas/:id/bloquear', executar(async (req, res) => {
    const id = idDaConta(req);
    bloquearConta(plataforma, { contaId: id, motivo: req.body?.motivo, agora: relogio() });
    registrar(req, 'whatsapp_conta_bloqueada', `conta ${id}`);
    return res.json(controleWhatsapp(plataforma));
  }));

  router.post('/whatsapp-controle/contas/:id/desbloquear', executar(async (req, res) => {
    const id = idDaConta(req);
    desbloquearConta(plataforma, { contaId: id, motivo: req.body?.motivo, agora: relogio() });
    registrar(req, 'whatsapp_conta_desbloqueada', `conta ${id}`);
    return res.json(controleWhatsapp(plataforma));
  }));

  router.post('/whatsapp-controle/pausa-global', executar(async (req, res) => {
    const ativa = req.body?.ativa;
    definirPausaGlobal(plataforma, { ativa, motivo: req.body?.motivo, agora: relogio() });
    registrar(req, ativa ? 'whatsapp_pausa_global_ligada' : 'whatsapp_pausa_global_desligada', '');
    return res.json(controleWhatsapp(plataforma));
  }));

  return router;
}
