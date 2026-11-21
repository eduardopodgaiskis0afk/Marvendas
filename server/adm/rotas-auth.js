import crypto from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { CHAVE_CONTA, TETO_CONTA_MIN, TETO_IP_MIN, chaveDeIp, mensagemBloqueio } from './bloqueio.js';
import { redeAproximada, resumoDoNavegador } from './eventos.js';
import { hashDeToken } from './alertas.js';

// Rotas de autenticação do Super ADM (montadas em /api/adm). Regras:
//  - Falha de qualquer tipo = mesma resposta e mesmo formato (sem dizer se o usuário existe ou se foi a senha)
//  - Duas etapas: senha → (desafio de 5 min, 5 tentativas) → código do aplicativo
//  - Mutação exige Origin presente e permitido (além de SameSite=Strict)
const MENSAGEM_CREDENCIAL = 'Usuário ou senha incorretos.';
const MENSAGEM_CODIGO = 'Código inválido ou expirado.';
const DESAFIO_MS = 5 * 60 * 1000;
const TENTATIVAS_DESAFIO = 5;

const texto = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

// Proteções comuns a TODAS as rotas do Super ADM: lista de IPs (opcional, fora = 404) e CSRF (Origin obrigatório
// e permitido em qualquer método que muda dados).
export function protecoesBasicas({ origens = [], ipsPermitidos = [] }) {
  const normalizarIp = (ip) => String(ip ?? '').replace(/^::ffff:/i, '');
  const liberados = new Set(ipsPermitidos.map(normalizarIp));
  return [
    (req, res, next) => (liberados.size && !liberados.has(normalizarIp(req.ip)) ? res.status(404).json({ erro: 'Rota não encontrada.' }) : next()),
    (req, res, next) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
      return origens.includes(req.headers.origin) ? next() : res.status(403).json({ erro: 'Origem não permitida.' });
    },
  ];
}

export function criarRotasAuth({ exigir2fa = true, adm, verificacao, sessoes, bloqueio, eventos, alertas, origens = [], ipsPermitidos = [], relogio = () => new Date(), limites = {} }) {
  const router = express.Router();
  const iso = (ms) => new Date(ms).toISOString();
  const limitador = rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 30,
    standardHeaders: 'draft-7', legacyHeaders: false, skipSuccessfulRequests: true,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  });

  router.use(...protecoesBasicas({ origens, ipsPermitidos }));

  router.use(sessoes.carregar);

  const contexto = (req) => ({ rede: redeAproximada(req.ip), ua: resumoDoNavegador(req.headers['user-agent']) });

  // Bloqueado agora? (por IP ou pela conta). Responde 429 e devolve true.
  function barrado(req, res) {
    const b = bloqueio.verificar(chaveDeIp(req.ip), CHAVE_CONTA);
    if (!b.bloqueado) return false;
    res.set('Retry-After', String(b.segundos));
    res.status(429).json({ erro: mensagemBloqueio(b.segundos) });
    return true;
  }

  // Registra a falha (IP + conta), grava o evento e, se ESTA falha bloqueou, avisa o dono por e-mail.
  function falha(req, tipo) {
    const c = contexto(req);
    const a = bloqueio.registrarFalha(chaveDeIp(req.ip), TETO_IP_MIN);
    const b = bloqueio.registrarFalha(CHAVE_CONTA, TETO_CONTA_MIN);
    eventos.registrar({ tipo, rede: c.rede, ua: c.ua });
    if (a.bloqueadoPorMin || b.bloqueadoPorMin) {
      eventos.registrar({ tipo: 'bloqueio', rede: c.rede, ua: c.ua, detalhe: `${Math.max(a.bloqueadoPorMin, b.bloqueadoPorMin)} min` });
      alertas.bloqueio({ rede: c.rede, navegador: c.ua });
    }
  }

  // Login concluído (senha e, se exigido, código): abre a sessão JÁ confirmada (vale como confirmação de identidade
  // por 10 min, o que permite abrir o ambiente próprio sem pedir de novo), registra e avisa.
  function concluirLogin(req, res) {
    const c = contexto(req);
    bloqueio.registrarSucesso(chaveDeIp(req.ip), CHAVE_CONTA);
    const { expiraEm } = sessoes.criar(res, { rede: c.rede, ua: c.ua, confirmado: true });
    eventos.registrar({ tipo: 'login_ok', rede: c.rede, ua: c.ua });
    alertas.novoAcesso({ rede: c.rede, navegador: c.ua });
    return res.json({ ok: true, usuario: { username: verificacao.lerUsuario().username }, expiraEm });
  }

  // ---- 1ª etapa: usuário + senha ----
  router.post('/login', limitador, async (req, res) => {
    if (barrado(req, res)) return;
    const { username, senha } = req.body ?? {};
    const r = await verificacao.usuarioESenha(typeof username === 'string' ? username.trim() : '', senha);
    if (!r.ok) {
      falha(req, 'login_falha');
      return res.status(401).json({ erro: MENSAGEM_CREDENCIAL });
    }
    if (r.suspenso) {
      const c = contexto(req);
      eventos.registrar({ tipo: 'login_suspenso', rede: c.rede, ua: c.ua });
      return res.status(403).json({ erro: 'Acesso por senha suspenso por segurança. Use "Recuperar acesso".', suspenso: true });
    }
    if (!exigir2fa) return concluirLogin(req, res); // 2FA desligado (decisão do dono nesta fase): só usuário e senha
    const token = crypto.randomBytes(32).toString('base64url');
    const agora = relogio().getTime();
    adm.prepare('INSERT INTO adm_login_pendente (token_hash, criado_em, expira_em) VALUES (?, ?, ?)').run(hashDeToken(token), iso(agora), iso(agora + DESAFIO_MS));
    adm.prepare('DELETE FROM adm_login_pendente WHERE expira_em < ?').run(iso(agora - 60 * 60 * 1000));
    return res.json({ etapa: 'codigo', desafio: token, expiraEm: iso(agora + DESAFIO_MS) });
  });

  // ---- 2ª etapa: código do aplicativo ----
  router.post('/login/2fa', limitador, (req, res) => {
    if (barrado(req, res)) return;
    const { desafio, codigo } = req.body ?? {};
    const agora = relogio().getTime();
    const d = texto(desafio, 100)
      ? adm.prepare('SELECT id, expira_em, tentativas, usado_em FROM adm_login_pendente WHERE token_hash = ?').get(hashDeToken(desafio))
      : undefined;
    if (!d || d.usado_em || d.expira_em <= iso(agora) || d.tentativas >= TENTATIVAS_DESAFIO) {
      falha(req, 'totp_falha');
      return res.status(401).json({ erro: MENSAGEM_CODIGO });
    }
    // a tentativa é contada ANTES de conferir: duas requisições simultâneas não ganham tentativa extra
    adm.prepare('UPDATE adm_login_pendente SET tentativas = tentativas + 1 WHERE id = ?').run(d.id);
    if (!verificacao.codigo(codigo)) {
      falha(req, 'totp_falha');
      return res.status(401).json({ erro: MENSAGEM_CODIGO });
    }
    // uso único do desafio (compare-and-swap)
    if (Number(adm.prepare('UPDATE adm_login_pendente SET usado_em = ? WHERE id = ? AND usado_em IS NULL').run(iso(agora), d.id).changes) !== 1) {
      falha(req, 'totp_falha');
      return res.status(401).json({ erro: MENSAGEM_CODIGO });
    }
    return concluirLogin(req, res);
  });

  // ---- estado da sessão (a tela decide o que mostrar) ----
  router.get('/sessao', (req, res) => {
    if (!req.admSessao) return res.json({ autenticado: false, doisFatores: exigir2fa });
    return res.json({
      autenticado: true, doisFatores: exigir2fa, usuario: { username: verificacao.lerUsuario().username },
      expiraEm: req.admSessao.expira_em, ociosoAte: req.admSessao.ocioso_ate, confirmado: sessoes.stepUpValido(req),
    });
  });

  router.post('/logout', (req, res) => {
    if (req.admSessao) { const c = contexto(req); eventos.registrar({ tipo: 'logout', rede: c.rede, ua: c.ua }); }
    sessoes.encerrar(req, res);
    res.json({ ok: true });
  });

  // ---- confirmação de identidade (senha + código novo) para ações sensíveis; vale 10 min ----
  router.post('/step-up', sessoes.exigir, limitador, async (req, res) => {
    if (barrado(req, res)) return;
    const { senha, codigo } = req.body ?? {};
    if (!(await verificacao.senhaAtual(senha)) || !verificacao.codigo(codigo)) {
      falha(req, 'step_up_falha');
      return res.status(401).json({ erro: 'Senha ou código incorretos. Se o código já foi usado, aguarde o próximo.' });
    }
    const c = contexto(req);
    bloqueio.registrarSucesso(chaveDeIp(req.ip), CHAVE_CONTA);
    eventos.registrar({ tipo: 'step_up_ok', rede: c.rede, ua: c.ua });
    return res.json({ ok: true, confirmadoAte: sessoes.marcarStepUp(req.admSessao.id) });
  });

  // ---- "Não fui eu" (link do e-mail de alerta; sem sessão) ----
  router.post('/nao-fui-eu', limitador, (req, res) => {
    const { token } = req.body ?? {};
    const agora = relogio().getTime();
    const linha = texto(token, 100) ? adm.prepare('SELECT id, expira_em, usado_em FROM adm_nao_fui_eu WHERE token_hash = ?').get(hashDeToken(token)) : undefined;
    const valido = linha && !linha.usado_em && linha.expira_em > iso(agora)
      && Number(adm.prepare('UPDATE adm_nao_fui_eu SET usado_em = ? WHERE id = ? AND usado_em IS NULL').run(iso(agora), linha.id).changes) === 1;
    if (!valido) return res.status(400).json({ erro: 'Link inválido ou expirado.' });
    const c = contexto(req);
    sessoes.revogarTodas('não fui eu');
    adm.prepare('UPDATE adm_usuario SET exigir_recuperacao = 1 WHERE id = 1').run();
    eventos.registrar({ tipo: 'nao_fui_eu', rede: c.rede, ua: c.ua });
    alertas.suspenso({ rede: c.rede, navegador: c.ua });
    return res.json({ ok: true, mensagem: 'Todas as sessões foram encerradas e o acesso por senha foi suspenso. Use "Recuperar acesso".' });
  });

  return router;
}
