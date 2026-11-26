import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { CAMPOS_ASSINATURA, ErroConta, STATUS, alterarAssinatura, alterarStatus, historicoDaConta, listarContas } from '../lib/contas.js';
import { criarConfirmacao } from './confirmacao.js';
import { protecoesBasicas } from './rotas-auth.js';

// Contas dos compradores vistas pelo Super ADM: SÓ metadados da assinatura e números/booleanos agregados
// (lib/contas.js: lista fechada de campos). Nenhuma rota daqui alcança cliente final, plano de serviço, WhatsApp,
// credencial ou template de comprador: esses dados não existem nos bancos deste processo.
//  - listar: sessão
//  - mudar situação: senha atual + código 2FA novo + motivo (auditado)
//  - "meu ambiente": sessão com identidade confirmada recentemente → bilhete de 60 s (veja lib/ponte.js)
export function criarRotasContas({ plataforma, ponte, sessoes, bloqueio, verificacao, eventos, alertas, origens, ipsPermitidos, relogio = () => new Date(), limites = {} }) {
  const router = express.Router();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));
  router.use(sessoes.carregar);
  router.use('/contas', sessoes.exigir);
  router.use('/meu-ambiente', sessoes.exigir);

  const limitador = rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 60, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  });
  router.use('/contas', limitador);
  router.use('/meu-ambiente', limitador);

  const { executar, contexto } = criarConfirmacao({
    verificacao, bloqueio, eventos, alertas,
    tratarErro: (e, res) => (e instanceof ErroConta ? (res.status(e.status).json({ erro: e.message }), true) : false),
  });

  // Lista de compradores (lista fechada de campos). Filtro opcional por situação: ?status=ATIVO,PENDENTE
  router.get('/contas', (req, res) => {
    const q = req.query.status;
    let filtro = null;
    if (q !== undefined) {
      filtro = typeof q === 'string' ? q.split(',').map((s) => s.trim()).filter(Boolean) : [];
      if (filtro.length === 0 || !filtro.every((s) => STATUS.includes(s))) return res.status(400).json({ erro: 'Situação inválida no filtro.' });
    }
    const contas = listarContas(plataforma).filter((c) => filtro === null || filtro.includes(c.status));
    return res.json({ contas });
  });

  const idDaConta = (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new ErroConta('Conta inválida.');
    return id;
  };

  router.get('/contas/:id/historico', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || !plataforma.prepare('SELECT 1 FROM contas WHERE id = ?').get(id)) return res.status(404).json({ erro: 'Conta não encontrada.' });
    return res.json({ itens: historicoDaConta(plataforma, id) });
  });

  // Editar a assinatura comercial (plano, valor, duração, vencimento, limite, contato): senha + código 2FA + motivo; tudo auditado.
  router.post('/contas/:id/assinatura', executar(async (req, res) => {
    const id = idDaConta(req);
    const corpo = req.body ?? {};
    const campos = Object.fromEntries(Object.entries(corpo).filter(([k]) => k !== 'senha' && k !== 'codigo' && k !== 'motivo'));
    const { motivo } = corpo;
    const r = alterarAssinatura(plataforma, { contaId: id, campos, motivo, ator: 'super_adm', agora: relogio() });
    const c = contexto(req);
    eventos.registrar({ tipo: 'conta_assinatura_alterada', rede: c.rede, ua: c.ua, detalhe: `conta ${id}: ${r.alterados.join(', ')}` });
    return res.json({ ok: true, alterados: r.alterados, campos: CAMPOS_ASSINATURA });
  }));

  router.post('/contas/:id/status', executar(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new ErroConta('Conta inválida.');
    const { para, motivo, ate } = req.body ?? {};
    const r = alterarStatus(plataforma, { contaId: id, para, motivo, ate, ator: 'super_adm', agora: relogio() });
    const c = contexto(req);
    eventos.registrar({ tipo: 'conta_status_alterado', rede: c.rede, ua: c.ua, detalhe: `conta ${id}: ${r.de}→${r.para}` });
    return res.json({ ok: true, ...r });
  }));

  // Entrar no PRÓPRIO ambiente de comprador. Exige identidade confirmada nos últimos 10 min (step-up).
  router.post('/meu-ambiente', sessoes.exigirStepUp, (req, res) => {
    if (!ponte) return res.status(503).json({ erro: 'Ponte indisponível neste servidor.' });
    const marcada = plataforma.prepare('SELECT 1 FROM contas WHERE uso_proprio = 1').get();
    if (!marcada) return res.status(409).json({ erro: 'Nenhuma conta de uso próprio definida neste servidor.' });
    const c = contexto(req);
    eventos.registrar({ tipo: 'meu_ambiente_bilhete', rede: c.rede, ua: c.ua });
    return res.json(ponte.emitir());
  });

  return router;
}
