import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { criarServicoMensagens } from '../services/mensagens.js';

// Envio manual de mensagem (só o admin). Montado em /api: cada rota declara o login e a permissão.
// NENHUMA rota recebe número de telefone: o destino é sempre o do cadastro do cliente da empresa da sessão.
const ID = /^\d{1,15}$/;

export function rotasMensagens(db, sessoes, { provedores, cripto, limitadores, relogio = () => new Date(), appUrl }) {
  const router = express.Router();
  const servico = criarServicoMensagens(db, { provedores, cripto, relogio, appUrl });
  const logado = sessoes.exigirLogin;
  const limite = limitadores?.alterar ? [limitadores.alterar] : [];
  const responder = (res, r) => (r.erro ? res.status(r.status).json({ erro: r.erro, ...(r.codigo && { codigo: r.codigo }) }) : res.json(r));
  const idCliente = (req, res) => {
    if (ID.test(req.params.id)) return true;
    res.status(404).json({ erro: 'Cliente não encontrado.' });
    return false;
  };

  router.post('/clientes/:id/mensagens/previa', logado, exigirPermissao('mensagens:enviar'), (req, res) => {
    if (!idCliente(req, res)) return undefined;
    const c = req.body !== null && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const cid = c.contratacaoId;
    if (cid !== undefined && cid !== null && !Number.isSafeInteger(cid)) return res.status(400).json({ erro: 'Serviço inválido.' });
    return responder(res, servico.previa(req.usuario.contaId, Number(req.params.id), { finalidade: c.finalidade, contratacaoId: cid }));
  });

  router.post('/clientes/:id/mensagens', logado, exigirPermissao('mensagens:enviar'), ...limite, async (req, res) => {
    if (!idCliente(req, res)) return undefined;
    return responder(res, await servico.enviar(req.usuario.contaId, req.usuario.id, Number(req.params.id), req.body));
  });

  // O6: agendar o envio manual para data e hora (sai pelo worker, com todas as guardas na hora do envio)
  router.post('/clientes/:id/mensagens/agendar', logado, exigirPermissao('mensagens:enviar'), ...limite, (req, res) => {
    if (!idCliente(req, res)) return undefined;
    return responder(res, servico.agendar(req.usuario.contaId, req.usuario.id, Number(req.params.id), req.body));
  });

  return router;
}
