import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import { emailValido, SENHA_MAX_BYTES, validarSenha } from '../lib/conta.js';
import { mensagemRedefinicao, mensagemSenhaAlterada } from '../lib/email.js';
import { mensagemBloqueio } from '../seguranca.js';

export const VALIDADE_MIN = 30;                 // validade do link
export const INTERVALO_MIN_MS = 2 * 60 * 1000;  // no mínimo 2 min entre e-mails para a mesma conta
export const MAX_POR_HORA = 5;                  // e no máximo 5 por hora (não deixa ninguém encher a caixa postal da vítima)
const RETENCAO_LINHAS_MS = 24 * 60 * 60 * 1000;

export const MSG_ESQUECI = 'Se existir uma conta com este e-mail, enviamos as instruções para criar uma nova senha.';
export const MSG_LINK_INVALIDO = 'Este link é inválido ou expirou. Peça um novo.';

const hashDoToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const FORMATO_TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

// Recuperação e troca de senha.
//  - O link é montado a partir de APP_URL (configuração), NUNCA do cabeçalho Host: senão um atacante
//    pediria o reset de outra pessoa com "Host: site-dele" e o e-mail legítimo levaria o token para ele.
//  - O token vai no FRAGMENTO da URL (#redefinir/<token>): fragmentos não são enviados ao servidor, não vão
//    para logs de proxy nem para o cabeçalho Referer.
//  - Resposta de "esqueci" é idêntica exista ou não a conta, e o trabalho (consulta, e-mail) roda DEPOIS de
//    responder, para o tempo também não revelar nada.
export function rotasSenha(db, sessoes, { limitadores, bloqueio, hashSenha, email, appUrl, relogio, logger, agendar }) {
  const router = express.Router();
  const base = appUrl.replace(/\/+$/, '');

  const usuarioPorEmail = db.prepare('SELECT id, nome, email FROM usuarios WHERE email = ?');
  const usuarioPorId = db.prepare('SELECT id, nome, email, senha_hash FROM usuarios WHERE id = ?');
  const resumoDaHora = db.prepare('SELECT count(*) AS n, max(criado_em) AS ultimo FROM senha_resets WHERE usuario_id = ? AND criado_em > ?');
  const expirarPendentes = db.prepare('UPDATE senha_resets SET expira_em = ? WHERE usuario_id = ? AND usado_em IS NULL AND expira_em > ?');
  const inserirToken = db.prepare('INSERT INTO senha_resets (usuario_id, token_hash, criado_em, expira_em) VALUES (?, ?, ?, ?)');
  const limparAntigas = db.prepare('DELETE FROM senha_resets WHERE criado_em < ?');
  const tokenValido = db.prepare('SELECT id, usuario_id FROM senha_resets WHERE token_hash = ? AND usado_em IS NULL AND expira_em > ?');
  // Uso único: só um pedido consegue marcar como usado (compare-and-swap), mesmo com requisições simultâneas
  const consumirToken = db.prepare('UPDATE senha_resets SET usado_em = ? WHERE id = ? AND usado_em IS NULL AND expira_em > ?');
  const atualizarHash = db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?');

  async function enviar(para, mensagem, evento) {
    try {
      await email.enviar({ para, assunto: mensagem.assunto, texto: mensagem.texto });
    } catch (erro) {
      logger.erro(evento, { erro }); // o log mascara; o e-mail falhar nunca vira erro para o usuário
    }
  }

  // Tudo que deve acontecer junto quando a senha muda: nova senha, sessões abertas derrubadas,
  // outros links de redefinição inutilizados. Chamar dentro de uma transação.
  function aplicarNovaSenha(usuarioId, novoHash, agoraIso) {
    atualizarHash.run(novoHash, usuarioId);
    sessoes.revogarTodas(usuarioId);
    expirarPendentes.run(agoraIso, usuarioId, agoraIso);
  }

  // ---------- 1) pedir o link ----------
  async function processarPedido(emailNormalizado) {
    const usuario = usuarioPorEmail.get(emailNormalizado);
    if (!usuario) return; // sem conta: nada a fazer (e ninguém de fora consegue perceber)

    const agora = relogio();
    const { n, ultimo } = resumoDaHora.get(usuario.id, new Date(agora.getTime() - 60 * 60 * 1000).toISOString());
    if (n >= MAX_POR_HORA || (ultimo && agora - new Date(ultimo) < INTERVALO_MIN_MS)) {
      logger.info('senha_reset_limitado', { usuario: usuario.id });
      return;
    }

    const token = crypto.randomBytes(32).toString('base64url'); // 256 bits
    const agoraIso = agora.toISOString();
    db.exec('BEGIN');
    try {
      expirarPendentes.run(agoraIso, usuario.id, agoraIso); // só o link mais recente vale
      inserirToken.run(usuario.id, hashDoToken(token), agoraIso, new Date(agora.getTime() + VALIDADE_MIN * 60 * 1000).toISOString());
      limparAntigas.run(new Date(agora.getTime() - RETENCAO_LINHAS_MS).toISOString());
      db.exec('COMMIT');
    } catch (erro) {
      db.exec('ROLLBACK');
      throw erro;
    }

    await enviar(usuario.email, mensagemRedefinicao({ nome: usuario.nome, link: `${base}/#redefinir/${token}`, minutos: VALIDADE_MIN }), 'email_redefinicao_falhou');
    logger.info('senha_reset_solicitado', { usuario: usuario.id });
  }

  router.post('/esqueci', limitadores.esqueci, (req, res) => {
    const { email: bruto } = req.body ?? {};
    if (!emailValido(bruto)) return res.status(400).json({ erro: 'Digite um e-mail válido.' });
    res.status(202).json({ mensagem: MSG_ESQUECI });
    agendar(() => processarPedido(bruto.trim().toLowerCase()));
    return undefined;
  });

  // ---------- 2) usar o link ----------
  router.post('/redefinir', limitadores.redefinir, async (req, res) => {
    const { token, novaSenha } = req.body ?? {};
    if (typeof token !== 'string' || !FORMATO_TOKEN.test(token)) return res.status(400).json({ erro: MSG_LINK_INVALIDO });

    const agoraIso = relogio().toISOString();
    const linha = tokenValido.get(hashDoToken(token), agoraIso);
    if (!linha) return res.status(400).json({ erro: MSG_LINK_INVALIDO }); // inexistente, vencido ou já usado: mesma resposta

    // Senha ruim NÃO gasta o link: a pessoa corrige e tenta de novo
    const erroSenha = validarSenha(novaSenha);
    if (erroSenha) return res.status(400).json({ erro: erroSenha });

    const novoHash = await hashSenha(novaSenha);
    db.exec('BEGIN');
    try {
      if (consumirToken.run(agoraIso, linha.id, agoraIso).changes !== 1) { // outro pedido usou primeiro
        db.exec('ROLLBACK');
        return res.status(400).json({ erro: MSG_LINK_INVALIDO });
      }
      aplicarNovaSenha(linha.usuario_id, novoHash, agoraIso);
      db.exec('COMMIT');
    } catch (erro) {
      db.exec('ROLLBACK');
      throw erro;
    }

    const usuario = usuarioPorId.get(linha.usuario_id);
    bloqueio.registrarSucesso(usuario.email); // quem provou ter o e-mail sai do bloqueio por tentativas
    logger.info('senha_redefinida', { usuario: usuario.id });
    agendar(() => enviar(usuario.email, mensagemSenhaAlterada({ nome: usuario.nome }), 'email_aviso_falhou'));
    // Sem login automático: a pessoa entra com a senha nova (nada de sessão nascendo de um link)
    return res.json({ ok: true });
  });

  // ---------- 3) trocar a senha estando logado ----------
  router.post('/alterar', sessoes.exigirLogin, limitadores.alterar, async (req, res) => {
    const { senhaAtual, novaSenha } = req.body ?? {};
    if (typeof senhaAtual !== 'string' || !senhaAtual) return res.status(400).json({ erro: 'Informe a senha atual.' });

    // Mesmo bloqueio progressivo do login: sessão roubada não vira máquina de adivinhar a senha
    const estado = bloqueio.verificar(req.usuario.email);
    if (estado.bloqueado) {
      return res.status(429).set('Retry-After', String(estado.segundos)).json({ erro: mensagemBloqueio(estado.segundos) });
    }

    const usuario = usuarioPorId.get(req.usuario.id);
    const atualConfere = Buffer.byteLength(senhaAtual, 'utf8') <= SENHA_MAX_BYTES && await bcrypt.compare(senhaAtual, usuario.senha_hash);
    if (!atualConfere) {
      bloqueio.registrarFalha(usuario.email);
      // 403 (e não 401): a pessoa ESTÁ logada, só errou a confirmação. 401 significa "sessão inválida" e o front
      // trataria como logout.
      return res.status(403).json({ erro: 'Senha atual incorreta.' });
    }

    const erroSenha = validarSenha(novaSenha);
    if (erroSenha) return res.status(400).json({ erro: erroSenha });
    if (novaSenha === senhaAtual) return res.status(400).json({ erro: 'A nova senha precisa ser diferente da atual.' });

    const novoHash = await hashSenha(novaSenha);
    const agoraIso = relogio().toISOString();
    db.exec('BEGIN');
    try {
      aplicarNovaSenha(usuario.id, novoHash, agoraIso); // derruba TODAS as sessões, inclusive esta...
      db.exec('COMMIT');
    } catch (erro) {
      db.exec('ROLLBACK');
      throw erro;
    }
    bloqueio.registrarSucesso(usuario.email);
    sessoes.iniciar(res, usuario.id, false); // ...e abre uma nova só para quem acabou de provar a senha
    logger.info('senha_alterada', { usuario: usuario.id });
    agendar(() => enviar(usuario.email, mensagemSenhaAlterada({ nome: usuario.nome }), 'email_aviso_falhou'));
    return res.json({ ok: true });
  });

  return router;
}
