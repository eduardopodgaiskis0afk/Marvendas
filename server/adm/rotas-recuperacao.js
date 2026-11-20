import crypto from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { AAD } from './chave-adm.js';
import { conferirChave } from './chaves-resgate.js';
import { CHAVE_CONTA, TETO_CONTA_MIN, TETO_IP_MIN, chaveDeIp, mensagemBloqueio } from './bloqueio.js';
import { redeAproximada, resumoDoNavegador } from './eventos.js';
import { hashDeToken } from './alertas.js';
import { ErroSetup, normalizarEmail } from './nucleo.js';
import { gerarSegredo, uriOtpauth, verificarTotp } from './totp.js';
import { protecoesBasicas } from './rotas-auth.js';

// Recuperação do Super ADM. Regras de ouro:
//  - A tela de pedido NUNCA confirma se o e-mail existe: sempre a mesma mensagem neutra.
//  - Recuperar exige DOIS fatores independentes de uma vez: (código do e-mail + código do aplicativo), ou, no caso de
//    um fator perdido, a chave de resgate no lugar SÓ do fator perdido (nunca no lugar dos dois).
//  - O código do e-mail NÃO vale como 2FA no login (senão recuperar viraria um fator só).
//  - Tudo o que falha responde igual ("Dados de recuperação inválidos ou expirados.") e conta para o bloqueio.
export const MSG_NEUTRA = 'Se o e-mail estiver autorizado, as instruções foram enviadas.';
export const MSG_FALHA = 'Dados de recuperação inválidos ou expirados.';
export const OTP_MS = 10 * 60 * 1000;
export const TICKET_MS = 15 * 60 * 1000;
const OTP_TENTATIVAS = 5;
const CHAVE_RECUPERACAO = 'recuperacao';

const iguais = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cadeia = (v, max) => (typeof v === 'string' && v.length <= max ? v : '');

export function criarRotasRecuperacao({ adm, cripto, nucleo, verificacao, sessoes, bloqueio, eventos, alertas, origens, ipsPermitidos, relogio = () => new Date(), limites = {}, agendar }) {
  const router = express.Router();
  const iso = (ms) => new Date(ms).toISOString();
  router.use(...protecoesBasicas({ origens, ipsPermitidos }));

  const limitador = rateLimit({
    windowMs: limites.windowMs ?? 15 * 60 * 1000, limit: limites.limit ?? 30, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  });
  const contexto = (req) => ({ rede: redeAproximada(req.ip), ua: resumoDoNavegador(req.headers['user-agent']) });

  function barrado(req, res) {
    const b = bloqueio.verificar(chaveDeIp(req.ip), CHAVE_RECUPERACAO);
    if (!b.bloqueado) return false;
    res.set('Retry-After', String(b.segundos));
    res.status(429).json({ erro: mensagemBloqueio(b.segundos) });
    return true;
  }
  function falha(req, res, mensagem = MSG_FALHA) {
    const c = contexto(req);
    const a = bloqueio.registrarFalha(chaveDeIp(req.ip), TETO_IP_MIN);
    const b = bloqueio.registrarFalha(CHAVE_RECUPERACAO, TETO_CONTA_MIN);
    eventos.registrar({ tipo: 'recuperacao_falha', rede: c.rede, ua: c.ua });
    if (a.bloqueadoPorMin || b.bloqueadoPorMin) alertas.bloqueio({ rede: c.rede, navegador: c.ua });
    return res.status(400).json({ erro: mensagem });
  }

  // Trabalho que NÃO pode alterar o tempo de resposta (pedido de código) roda depois de responder.
  const executarDepois = agendar ?? ((tarefa) => { setImmediate(() => { Promise.resolve().then(tarefa).catch(() => {}); }); });

  const emailConfere = (email) => iguais(cripto.hash(normalizarEmail(cadeia(email, 320))), nucleo.hashEmailAtivo());

  // Código do e-mail: conta a tentativa ANTES de conferir (5 no máximo por código). Devolve o id se confere.
  function validarOtp(codigo) {
    const r = adm.prepare('SELECT id, sal, otp_hash FROM adm_recuperacoes WHERE usado_em IS NULL AND expira_em > ? AND tentativas < ? ORDER BY id DESC LIMIT 1').get(iso(relogio().getTime()), OTP_TENTATIVAS);
    if (!r) return null;
    adm.prepare('UPDATE adm_recuperacoes SET tentativas = tentativas + 1 WHERE id = ?').run(r.id);
    if (typeof codigo !== 'string' || !/^\d{8}$/.test(codigo)) return null;
    return iguais(cripto.hash(r.sal + codigo), r.otp_hash) ? r.id : null;
  }

  function concluirOk(req, res, { aviso }) {
    const c = contexto(req);
    sessoes.revogarTodas('recuperação');
    bloqueio.registrarSucesso(chaveDeIp(req.ip), CHAVE_RECUPERACAO, CHAVE_CONTA);
    eventos.registrar({ tipo: 'recuperacao_ok', rede: c.rede, ua: c.ua, detalhe: aviso });
    alertas.aviso({ tipo: 'recuperacao_ok', assunto: 'Acesso ao Super ADM recuperado', corpo: `O acesso foi recuperado (${aviso}). A senha foi redefinida e todas as sessões foram encerradas.`, rede: c.rede, navegador: c.ua });
    return res.json({ ok: true });
  }

  // Erros de política (senha fraca, e-mail inválido) voltam com a mensagem; qualquer outro vira falha genérica.
  const tratar = (req, res, e) => {
    if (e instanceof ErroSetup) return falha(req, res, e.message);
    throw e;
  };

  // ---- 1) pedir o código temporário (resposta SEMPRE neutra) ----
  router.post('/recuperar/pedir', limitador, (req, res) => {
    const c = contexto(req);
    const agora = relogio().getTime();
    // só o cálculo do hash (igual nos dois casos) acontece antes da resposta; o resto (banco, e-mail) roda depois
    const confere = (nucleo.aplicarEmailPendenteVencido(), emailConfere(req.body?.email));
    executarDepois(async () => {
    if (confere) {
      const ult = adm.prepare('SELECT max(criado_em) AS t, count(*) AS n FROM adm_recuperacoes WHERE criado_em > ?').get(iso(agora - 60 * 60 * 1000));
      const cedo = ult.t && agora - new Date(ult.t).getTime() < 60 * 1000; // 1 por minuto
      if (!cedo && ult.n < 5) {                                              // 5 por hora
        const codigo = String(crypto.randomInt(0, 100_000_000)).padStart(8, '0');
        const sal = crypto.randomBytes(16).toString('base64');
        const id = Number(adm.prepare('INSERT INTO adm_recuperacoes (sal, otp_hash, criado_em, expira_em) VALUES (?, ?, ?, ?)').run(sal, cripto.hash(sal + codigo), iso(agora), iso(agora + OTP_MS)).lastInsertRowid);
        adm.prepare('UPDATE adm_recuperacoes SET usado_em = ? WHERE usado_em IS NULL AND id <> ?').run(iso(agora), id); // só o último vale
        adm.prepare('DELETE FROM adm_recuperacoes WHERE criado_em < ?').run(iso(agora - 24 * 60 * 60 * 1000));
        alertas.aviso({
          tipo: 'otp', assunto: 'Código para recuperar o acesso ao Super ADM',
          corpo: `Alguém pediu para recuperar o acesso. Seu código temporário é:\n\n    ${codigo}\n\nVale por 10 minutos, 5 tentativas e uso único. Ele sozinho NÃO entra na conta: a recuperação também exige o código do aplicativo (ou uma chave de resgate). Se não foi você, ignore e use o link abaixo.`,
          rede: c.rede, navegador: c.ua,
        });
        eventos.registrar({ tipo: 'recuperacao_pedida', rede: c.rede, ua: c.ua });
      }
    } else {
      eventos.registrar({ tipo: 'recuperacao_pedida_desconhecida', rede: c.rede, ua: c.ua });
    }
    });
    return res.json({ mensagem: MSG_NEUTRA });
  });

  // ---- 2) concluir: e-mail + código do e-mail + código do aplicativo (os DOIS, na mesma chamada) ----
  router.post('/recuperar/concluir', limitador, async (req, res) => {
    if (barrado(req, res)) return;
    const { email, codigoEmail, codigoApp, novaSenha } = req.body ?? {};
    nucleo.aplicarEmailPendenteVencido();
    const emailOk = emailConfere(email);
    const otpId = validarOtp(codigoEmail);
    const appOk = verificacao.codigo(codigoApp); // sempre avalia (sem atalho): tempo e efeito iguais
    if (!(emailOk && otpId !== null && appOk)) return falha(req, res);
    try { await nucleo.recuperar({ senha: novaSenha, otpId }); } catch (e) { return tratar(req, res, e); }
    return concluirOk(req, res, { aviso: 'e-mail + código + aplicativo' });
  });

  // ---- 3) perdi o APLICATIVO: chave de resgate + código do e-mail → novo 2FA, confirmado com o 1º código ----
  router.post('/recuperar/app-perdido/iniciar', limitador, async (req, res) => {
    if (barrado(req, res)) return;
    const { email, chave, codigoEmail } = req.body ?? {};
    const emailOk = emailConfere(email);
    const otpId = validarOtp(codigoEmail);
    const numero = conferirChave(chave, nucleo.chavesAtivas());
    if (!(emailOk && otpId !== null && numero !== null)) return falha(req, res);
    const segredo = gerarSegredo();
    const token = crypto.randomBytes(32).toString('base64url');
    const agora = relogio().getTime();
    adm.prepare(
      'INSERT INTO adm_recuperacao_tickets (token_hash, totp_pendente_cifrado, chave_numero, otp_id, criado_em, expira_em) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(hashDeToken(token), cripto.cifrar(segredo, AAD.totpPendente), numero, otpId, iso(agora), iso(agora + TICKET_MS));
    const uri = uriOtpauth({ segredo, conta: verificacao.lerUsuario().username });
    return res.json({ ticket: token, segredo, uri, qr: await QRCode.toDataURL(uri), expiraEm: iso(agora + TICKET_MS) });
  });

  router.post('/recuperar/app-perdido/concluir', limitador, async (req, res) => {
    if (barrado(req, res)) return;
    const { ticket, codigoApp, novaSenha } = req.body ?? {};
    const agora = relogio().getTime();
    const t = adm.prepare('SELECT id, totp_pendente_cifrado, chave_numero, otp_id, tentativas FROM adm_recuperacao_tickets WHERE token_hash = ? AND usado_em IS NULL AND expira_em > ?')
      .get(hashDeToken(cadeia(ticket, 100)), iso(agora));
    if (!t || t.tentativas >= OTP_TENTATIVAS) return falha(req, res);
    adm.prepare('UPDATE adm_recuperacao_tickets SET tentativas = tentativas + 1 WHERE id = ?').run(t.id);
    const segredo = cripto.decifrar(t.totp_pendente_cifrado, AAD.totpPendente);
    const passo = verificarTotp(segredo, codigoApp, { agora: relogio() });
    if (passo === null) return falha(req, res);
    try {
      await nucleo.recuperar({ senha: novaSenha, totpSegredo: segredo, totpPasso: passo, chaveNumero: t.chave_numero, otpId: t.otp_id, ticketId: t.id });
    } catch (e) { return tratar(req, res, e); }
    return concluirOk(req, res, { aviso: 'chave de resgate + e-mail, novo aplicativo' });
  });

  // ---- 4) perdi o E-MAIL: chave de resgate + código do aplicativo → novo e-mail oficial ----
  router.post('/recuperar/email-perdido', limitador, async (req, res) => {
    if (barrado(req, res)) return;
    const { chave, codigoApp, novoEmail, novaSenha } = req.body ?? {};
    const numero = conferirChave(chave, nucleo.chavesAtivas());
    const appOk = verificacao.codigo(codigoApp);
    if (numero === null || !appOk) return falha(req, res);
    const antigo = nucleo.emailAtivo();
    try {
      await nucleo.recuperar({ senha: novaSenha, emailNovo: cadeia(novoEmail, 320), chaveNumero: numero });
    } catch (e) { return tratar(req, res, e); }
    const c = contexto(req);
    // o e-mail ANTIGO também é avisado (se ainda existir, quem o controla vê que o acesso foi recuperado)
    alertas.aviso({ tipo: 'email_trocado', para: antigo, assunto: 'E-mail oficial do Super ADM foi substituído', corpo: 'Na recuperação com chave de resgate, o e-mail oficial foi substituído por outro.', rede: c.rede, navegador: c.ua });
    return concluirOk(req, res, { aviso: 'chave de resgate + aplicativo, novo e-mail' });
  });

  return router;
}
