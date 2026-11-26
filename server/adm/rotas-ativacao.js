import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { ErroConta } from '../lib/contas.js';
import {
  CONVITE_VALIDADE_DIAS, cancelarConvite, criarConvite, listarConvites, listarPagamentos, listarTrocasEmail, marcarConviteEnviado, registrarPagamentoManual, reenviarConvite, solicitarTrocaEmail,
} from '../lib/ativacao.js';
import { mensagemConvite } from '../lib/email.js';
import { criarConfirmacao } from './confirmacao.js';
import { protecoesBasicas } from './rotas-auth.js';

// Venda direta, faturamento manual e troca de e-mail (T20). Só plataforma.db: o Super ADM nunca vê nem define a senha do
// comprador (ele cria um CONVITE e o comprador escolhe a senha pelo link) e nunca alcança o e-mail de login (só PEDE a troca).
// Toda escrita exige senha + código 2FA + motivo, é idempotente por chave e fica na auditoria.
export function criarRotasAtivacao({ plataforma, sessoes, bloqueio, verificacao, eventos, alertas, origens, ipsPermitidos, relogio = () => new Date(), limites = {}, email, appUrl = 'http://localhost:5173', agendar = (t) => setImmediate(t), logger }) {
  const router = express.Router();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));
  router.use(sessoes.carregar);
  for (const p of ['/ativacoes', '/contas']) router.use(p, sessoes.exigir);
  const limitador = rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 60, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  });
  router.use('/ativacoes', limitador);

  const { executar, contexto } = criarConfirmacao({
    verificacao, bloqueio, eventos, alertas,
    tratarErro: (e, res) => (e instanceof ErroConta ? (res.status(e.status).json({ erro: e.message }), true) : false),
  });
  const base = appUrl.replace(/\/+$/, '');
  const idDe = (req) => { const id = Number(req.params.id); if (!Number.isInteger(id) || id <= 0) throw new ErroConta('Identificador inválido.'); return id; };
  const campos = (corpo, proibidas) => Object.fromEntries(Object.entries(corpo ?? {}).filter(([k]) => !proibidas.includes(k)));
  const CONFIRMACAO = ['senha', 'codigo'];

  // O envio roda depois da resposta (o Super ADM não espera o SMTP). O link usa APP_URL (configuração), nunca o cabeçalho Host,
  // e o token vai no FRAGMENTO: não é enviado a servidores, proxies nem ao Referer.
  const enviarConvite = (id, token) => {
    const c = plataforma.prepare('SELECT nome, email FROM convites_ativacao WHERE id = ?').get(id);
    agendar(async () => {
      try {
        await email.enviar({ para: c.email, ...mensagemConvite({ nome: c.nome, link: `${base}/#convite/${token}`, dias: CONVITE_VALIDADE_DIAS }) });
        marcarConviteEnviado(plataforma, id, relogio());
      } catch (e) { logger?.erro('convite_email_falhou', { erro: e }); }
    });
  };

  router.get('/ativacoes', (_req, res) => res.json({ convites: listarConvites(plataforma, relogio()) }));

  router.post('/ativacoes', executar(async (req, res) => {
    const c = campos(req.body, CONFIRMACAO);
    const r = criarConvite(plataforma, { chave: c.chave, nome: c.nome, email: c.email, plano: c.plano, pagamento: c.pagamento ?? null, motivo: c.motivo, agora: relogio() });
    const ctx = contexto(req);
    if (r.repetido) return res.json({ id: r.id, repetido: true, estado: r.estado });
    eventos.registrar({ tipo: 'ativacao_criada', rede: ctx.rede, ua: ctx.ua, detalhe: `convite ${r.id}` });
    enviarConvite(r.id, r.token);
    return res.status(201).json({ id: r.id, repetido: false, estado: r.estado });
  }));

  router.post('/ativacoes/:id/reenviar', executar(async (req, res) => {
    const id = idDe(req);
    const { token } = reenviarConvite(plataforma, { id, motivo: req.body?.motivo, agora: relogio() });
    const ctx = contexto(req);
    eventos.registrar({ tipo: 'ativacao_reenviada', rede: ctx.rede, ua: ctx.ua, detalhe: `convite ${id}` });
    enviarConvite(id, token);
    return res.json({ ok: true });
  }));

  router.post('/ativacoes/:id/cancelar', executar(async (req, res) => {
    const id = idDe(req);
    cancelarConvite(plataforma, { id, motivo: req.body?.motivo, agora: relogio() });
    const ctx = contexto(req);
    eventos.registrar({ tipo: 'ativacao_cancelada', rede: ctx.rede, ua: ctx.ua, detalhe: `convite ${id}` });
    return res.json({ ok: true });
  }));

  // Faturamento manual de uma conta existente (renovação por fora): idempotente, estende o vencimento, pode reativar.
  router.get('/contas/:id/pagamentos', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || !plataforma.prepare('SELECT 1 FROM contas WHERE id = ?').get(id)) return res.status(404).json({ erro: 'Conta não encontrada.' });
    return res.json({ pagamentos: listarPagamentos(plataforma, id) });
  });

  router.post('/contas/:id/pagamentos', executar(async (req, res) => {
    const id = idDe(req);
    const c = campos(req.body, CONFIRMACAO);
    const r = registrarPagamentoManual(plataforma, { contaId: id, chave: c.chave, valorCentavos: c.valorCentavos, referenciaDias: c.referenciaDias, recebidoEm: c.recebidoEm, motivo: c.motivo, ativar: c.ativar ?? false, agora: relogio() });
    const ctx = contexto(req);
    if (!r.repetido) eventos.registrar({ tipo: 'pagamento_manual_registrado', rede: ctx.rede, ua: ctx.ua, detalhe: `conta ${id}: pagamento ${r.id}` });
    return res.status(r.repetido ? 200 : 201).json(r);
  }));

  router.get('/contas/:id/trocas-email', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || !plataforma.prepare('SELECT 1 FROM contas WHERE id = ?').get(id)) return res.status(404).json({ erro: 'Conta não encontrada.' });
    return res.json({ trocas: listarTrocasEmail(plataforma, id) });
  });

  // Pede a troca do e-mail de LOGIN. Quem aplica (e avisa o e-mail antigo e o novo) é o app dos compradores.
  router.post('/contas/:id/trocar-email', executar(async (req, res) => {
    const id = idDe(req);
    const r = solicitarTrocaEmail(plataforma, { contaId: id, novoEmail: req.body?.novoEmail, motivo: req.body?.motivo, agora: relogio() });
    const ctx = contexto(req);
    eventos.registrar({ tipo: 'troca_email_solicitada', rede: ctx.rede, ua: ctx.ua, detalhe: `conta ${id}` });
    return res.status(202).json({ id: r.id, estado: 'PENDENTE' });
  }));

  return router;
}
