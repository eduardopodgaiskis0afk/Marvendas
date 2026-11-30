import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { criarCobrancaAgrupada } from '../services/cobranca-agrupada.js';

// Cobrança agrupada de UM cliente (vários serviços, um total). Só o admin (a mesma permissão do envio de mensagem).
// A empresa vem sempre da sessão; o corpo diz só QUAIS serviços (nunca valor nem total: o servidor calcula).
// O ENVIO da mensagem continua pela rota de mensagens que já existe (mesmas guardas do WhatsApp); aqui só nasce a cobrança.
// Montado em /api: cada rota declara o próprio login e permissão.
const ID = /^\d{1,15}$/;

export function rotasCobrancaAgrupada(db, sessoes, { limitadores, relogio = () => new Date() } = {}) {
  const router = express.Router();
  const servico = criarCobrancaAgrupada(db, { relogio });
  const logado = sessoes.exigirLogin;
  const pode = exigirPermissao('mensagens:enviar');
  const limite = limitadores?.alterar ? [limitadores.alterar] : [];
  const responder = (res, r, ok = 200) => (r.erro ? res.status(r.status).json({ erro: r.erro, ...(r.codigo && { codigo: r.codigo }), ...(r.inelegiveis && { inelegiveis: r.inelegiveis }) }) : res.status(ok).json(r));
  const clienteValido = (req, res) => {
    if (ID.test(req.params.id)) return true;
    res.status(404).json({ erro: 'Cliente não encontrado.' });
    return false;
  };

  router.get('/clientes/:id/cobranca-agrupada/servicos', logado, pode, (req, res) => {
    if (!clienteValido(req, res)) return undefined;
    return responder(res, servico.servicos(req.usuario.contaId, Number(req.params.id)));
  });

  router.post('/clientes/:id/cobranca-agrupada/previa', logado, pode, (req, res) => {
    if (!clienteValido(req, res)) return undefined;
    return responder(res, servico.previa(req.usuario.contaId, Number(req.params.id), req.body));
  });

  router.post('/clientes/:id/cobranca-agrupada', logado, pode, ...limite, (req, res) => {
    if (!clienteValido(req, res)) return undefined;
    const r = servico.criar(req.usuario.contaId, req.usuario.id, Number(req.params.id), req.body);
    return responder(res, r, r.repetida ? 200 : 201);
  });

  router.get('/clientes/:id/cobrancas-agrupadas', logado, pode, (req, res) => {
    if (!clienteValido(req, res)) return undefined;
    return responder(res, servico.doCliente(req.usuario.contaId, Number(req.params.id)));
  });

  return router;
}
