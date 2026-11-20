import express from 'express';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { CHAVE_CONTA, TETO_CONTA_MIN, TETO_IP_MIN, chaveDeIp, mensagemBloqueio } from './bloqueio.js';
import { redeAproximada, resumoDoNavegador } from './eventos.js';
import { ErroSetup } from './nucleo.js';
import { protecoesBasicas } from './rotas-auth.js';

// Painel "Segurança da Conta" (API). Exige sessão e, em TODA ação que altera credencial, a senha atual + um código
// 2FA novo NO CORPO DA PRÓPRIA REQUISIÇÃO (uma sessão roubada, sozinha, não muda nada). Erros de confirmação contam
// no mesmo bloqueio do login: ninguém usa uma sessão aberta para adivinhar a senha.
const MSG_CONFIRMACAO = 'Senha ou código incorretos. Se o código já foi usado, aguarde o próximo.';

const mascarar = (email) => {
  const [u = '', d = ''] = String(email).split('@');
  return `${u.slice(0, 1)}***@${d}`;
};

export function criarRotasConta({ nucleo, verificacao, sessoes, bloqueio, eventos, alertas, origens, ipsPermitidos, limites = {} }) {
  const router = express.Router();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));
  router.use(sessoes.carregar);
  router.use('/conta', sessoes.exigir);
  router.use('/sessoes', sessoes.exigir);
  router.use('/eventos', sessoes.exigir);

  const limitador = rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 60, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  });
  router.use('/conta', limitador);
  router.use('/sessoes', limitador);

  const contexto = (req) => ({ rede: redeAproximada(req.ip), ua: resumoDoNavegador(req.headers['user-agent']) });

  // Confirma senha atual + código 2FA. Devolve true; senão já respondeu (429/401).
  async function confirmado(req, res) {
    const b = bloqueio.verificar(chaveDeIp(req.ip), CHAVE_CONTA);
    if (b.bloqueado) { res.set('Retry-After', String(b.segundos)); res.status(429).json({ erro: mensagemBloqueio(b.segundos) }); return false; }
    const { senha, codigo } = req.body ?? {};
    const senhaOk = await verificacao.senhaAtual(senha);
    const codigoOk = senhaOk && verificacao.codigo(codigo); // só gasta o código se a senha confere
    if (senhaOk && codigoOk) { bloqueio.registrarSucesso(chaveDeIp(req.ip), CHAVE_CONTA); return true; }
    const c = contexto(req);
    const a1 = bloqueio.registrarFalha(chaveDeIp(req.ip), TETO_IP_MIN);
    const a2 = bloqueio.registrarFalha(CHAVE_CONTA, TETO_CONTA_MIN);
    eventos.registrar({ tipo: 'confirmacao_falha', rede: c.rede, ua: c.ua });
    if (a1.bloqueadoPorMin || a2.bloqueadoPorMin) alertas.bloqueio({ rede: c.rede, navegador: c.ua });
    res.status(401).json({ erro: MSG_CONFIRMACAO });
    return false;
  }

  const registrar = (req, tipo, detalhe = '') => { const c = contexto(req); eventos.registrar({ tipo, rede: c.rede, ua: c.ua, detalhe }); return c; };
  const executar = (fn) => async (req, res, next) => {
    try {
      if (!(await confirmado(req, res))) return undefined;
      return await fn(req, res);
    } catch (e) {
      if (e instanceof ErroSetup) return res.status(400).json({ erro: e.message });
      return next(e);
    }
  };

  // ---- leitura (sem segredo algum) ----
  router.get('/conta', (_req, res) => {
    nucleo.aplicarEmailPendenteVencido();
    const s = nucleo.lerSeguranca();
    const u = verificacao.lerUsuario();
    const restantes = nucleo.chavesAtivas().length;
    res.json({
      usuario: u.username,
      email: mascarar(nucleo.emailAtivo()),
      emailPendente: s.email_pendente_cifrado ? { email: mascarar(nucleo.emailPendente()), ativaEm: s.email_pendente_ativa_em } : null,
      dois_fatores: { configurado: true, reconfiguracaoPendente: Boolean(s.totp_pendente_cifrado) },
      chaves: { restantes, geradasEm: s.chaves_geradas_em, refazer: s.forcar_rotacao_chaves === 1 || restantes <= 2 },
      suspenso: u.exigir_recuperacao === 1,
    });
  });

  router.get('/sessoes', (req, res) => res.json({ sessoes: sessoes.listar(req.admSessao.id) }));
  router.get('/eventos', (req, res) => res.json({ eventos: eventos.listar(Math.floor(Number(req.query.limite)) || 100) }));

  // ---- sessões ----
  router.delete('/sessoes/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erro: 'Sessão inválida.' });
    if (id === req.admSessao.id) return res.status(400).json({ erro: 'Para encerrar esta sessão use "Sair".' });
    if (!sessoes.revogar(id)) return res.status(404).json({ erro: 'Sessão não encontrada.' });
    registrar(req, 'sessao_revogada');
    return res.json({ ok: true });
  });

  router.post('/sessoes/encerrar-todas', executar(async (req, res) => {
    const n = sessoes.revogarTodas('encerradas pelo dono');
    registrar(req, 'sessoes_encerradas', `${n} sessões`);
    res.clearCookie(sessoes.NOME, { httpOnly: true, sameSite: 'strict', path: '/' });
    return res.json({ ok: true, encerradas: n });
  }));

  // ---- credenciais ----
  router.post('/conta/usuario', executar(async (req, res) => {
    nucleo.trocarUsuario(req.body?.novoUsuario);
    const c = registrar(req, 'usuario_alterado');
    alertas.aviso({ tipo: 'usuario_alterado', assunto: 'Usuário do Super ADM alterado', corpo: 'O nome de usuário do Super ADM foi alterado.', rede: c.rede, navegador: c.ua });
    return res.json({ ok: true });
  }));

  router.post('/conta/senha', executar(async (req, res) => {
    await nucleo.trocarSenha(req.body?.novaSenha);
    const n = sessoes.revogarTodas('senha alterada', { exceto: req.admSessao.id });
    const c = registrar(req, 'senha_alterada', `${n} outras sessões encerradas`);
    alertas.aviso({ tipo: 'senha_alterada', assunto: 'Senha do Super ADM alterada', corpo: 'A senha do Super ADM foi alterada e as outras sessões foram encerradas.', rede: c.rede, navegador: c.ua });
    return res.json({ ok: true, sessoesEncerradas: n });
  }));

  router.post('/conta/email', executar(async (req, res) => {
    const { ativaEm, novo } = nucleo.pedirTrocaEmail(req.body?.novoEmail);
    const c = registrar(req, 'email_troca_pedida');
    // o e-mail ATUAL é avisado (e pode cancelar com "Não fui eu"); o novo recebe só um aviso informativo
    alertas.aviso({ tipo: 'email_troca_pedida', assunto: 'Troca do e-mail oficial do Super ADM pedida', corpo: `Foi pedida a troca do e-mail oficial. O novo endereço só valerá para recuperação a partir de ${ativaEm}. Até lá este e-mail continua sendo o oficial.`, rede: c.rede, navegador: c.ua });
    alertas.aviso({ tipo: 'email_troca_pedida_novo', para: novo, comLink: false, assunto: 'Este e-mail foi indicado como oficial do Super ADM', corpo: `Este endereço foi indicado como e-mail oficial de recuperação e passará a valer em ${ativaEm}. Se você não reconhece, ignore.`, rede: c.rede, navegador: c.ua });
    return res.json({ ok: true, ativaEm });
  }));

  router.post('/conta/email/cancelar', executar(async (req, res) => {
    nucleo.cancelarEmailPendente();
    registrar(req, 'email_troca_cancelada');
    return res.json({ ok: true });
  }));

  // ---- 2FA ----
  router.post('/conta/2fa/iniciar', executar(async (req, res) => {
    const { segredo, uri } = nucleo.iniciarNovoTotp();
    registrar(req, 'totp_reconfiguracao_iniciada');
    return res.json({ segredo, uri, qr: await QRCode.toDataURL(uri) });
  }));

  router.post('/conta/2fa/confirmar', async (req, res, next) => {
    try {
      const b = bloqueio.verificar(chaveDeIp(req.ip), CHAVE_CONTA);
      if (b.bloqueado) { res.set('Retry-After', String(b.segundos)); return res.status(429).json({ erro: mensagemBloqueio(b.segundos) }); }
      if (!nucleo.confirmarNovoTotp(req.body?.codigo)) {
        bloqueio.registrarFalha(chaveDeIp(req.ip), TETO_IP_MIN); bloqueio.registrarFalha(CHAVE_CONTA, TETO_CONTA_MIN);
        return res.status(400).json({ erro: 'Código incorreto ou expirado. Confira o aplicativo novo.' });
      }
      const n = sessoes.revogarTodas('2FA reconfigurado', { exceto: req.admSessao.id });
      const c = registrar(req, 'totp_reconfigurado', `${n} outras sessões encerradas`);
      alertas.aviso({ tipo: 'totp_reconfigurado', assunto: 'Autenticação em dois fatores do Super ADM reconfigurada', corpo: 'O aplicativo autenticador do Super ADM foi trocado e as outras sessões foram encerradas.', rede: c.rede, navegador: c.ua });
      return res.json({ ok: true });
    } catch (e) { return next(e); }
  });

  // ---- chaves de resgate ----
  router.post('/conta/chaves/regenerar', executar(async (req, res) => {
    const { chaves } = nucleo.regenerarChaves();
    const c = registrar(req, 'chaves_regeneradas');
    alertas.aviso({ tipo: 'chaves_regeneradas', assunto: 'Chaves de resgate do Super ADM regeneradas', corpo: 'Um novo conjunto de chaves de resgate foi gerado. As anteriores não valem mais.', rede: c.rede, navegador: c.ua });
    return res.json({ chaves, aviso: 'Guarde agora: elas não serão mostradas de novo.' });
  }));

  return router;
}
