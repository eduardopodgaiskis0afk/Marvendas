import crypto from 'node:crypto';
import express from 'express';
import { validarSenha } from '../lib/conta.js';
import { garantirConta } from '../lib/plataforma.js';
import { semearTemplates } from '../lib/semear-templates.js';

// Aceite do convite de ativação manual (T20). PÚBLICO (quem recebe o link ainda não tem conta). O comprador escolhe a PRÓPRIA senha:
// o Super ADM nunca a vê nem a define. O token (256 bits) só existe no e-mail e como hash na plataforma; uso único, com validade.
// Resposta neutra para link inválido, usado, cancelado ou vencido (ninguém descobre qual). Cria a conta no privado.db e aplica o
// contrato (plano, valor, validade, limite) e o pagamento manual no plataforma.db.
export const MSG_CONVITE_INVALIDO = 'Este link é inválido ou expirou. Peça um novo ao responsável pela sua conta.';
const FORMATO_TOKEN = /^[A-Za-z0-9_-]{20,100}$/;
const somarDias = (data, dias) => { const [a, m, d] = data.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10); };

export function rotasConvite(db, plataforma, { limitadores, hashSenha, relogio = () => new Date(), logger }) {
  const router = express.Router();
  const porToken = plataforma.prepare("SELECT id, nome, email, plano_nome, valor_centavos, duracao_dias, vence_em, limite, token_hash FROM convites_ativacao WHERE token_hash = ? AND estado = 'PENDENTE' AND expira_em > ?");
  const reservar = plataforma.prepare("UPDATE convites_ativacao SET estado = 'USADO', usado_em = ?, token_hash = NULL WHERE id = ? AND token_hash = ? AND estado = 'PENDENTE' AND expira_em > ?");
  const devolver = plataforma.prepare("UPDATE convites_ativacao SET estado = 'PENDENTE', usado_em = NULL, token_hash = ? WHERE id = ? AND estado = 'USADO' AND conta_id IS NULL");
  const concluir = plataforma.prepare('UPDATE convites_ativacao SET conta_id = ? WHERE id = ?');
  const inserirUsuario = db.prepare('INSERT INTO usuarios (nome, email, senha_hash) VALUES (?, ?, ?)');
  const pagamento = plataforma.prepare('SELECT recebido_em, referencia_dias FROM pagamentos_manuais WHERE convite_id = ? ORDER BY id LIMIT 1');
  const hashDe = (t) => crypto.createHash('sha256').update(t).digest('hex');
  const lerToken = (corpo) => (typeof corpo?.token === 'string' && FORMATO_TOKEN.test(corpo.token) ? corpo.token : null);
  const limite = limitadores?.redefinir ? [limitadores.redefinir] : [];

  // O formulário confere o link antes de pedir a senha: mostra só o que o comprador já sabe (nome, e-mail, plano).
  router.post('/verificar', ...limite, (req, res) => {
    const token = lerToken(req.body);
    const c = token ? porToken.get(hashDe(token), relogio().toISOString()) : null;
    if (!c) return res.status(400).json({ erro: MSG_CONVITE_INVALIDO });
    return res.json({ nome: c.nome, email: c.email, planoNome: c.plano_nome });
  });

  router.post('/aceitar', ...limite, async (req, res) => {
    const token = lerToken(req.body);
    const agora = relogio();
    const c = token ? porToken.get(hashDe(token), agora.toISOString()) : null;
    if (!c) return res.status(400).json({ erro: MSG_CONVITE_INVALIDO });
    const erroSenha = validarSenha(req.body?.senha);
    if (erroSenha) return res.status(400).json({ erro: erroSenha }); // senha fraca não gasta o convite
    const hash = await hashSenha(req.body.senha);

    // 1) reserva o convite (uso único mesmo com dois pedidos simultâneos); 2) cria o usuário; 3) aplica o contrato
    if (Number(reservar.run(agora.toISOString(), c.id, c.token_hash, agora.toISOString()).changes) !== 1) return res.status(400).json({ erro: MSG_CONVITE_INVALIDO });
    let usuarioId;
    try {
      usuarioId = Number(inserirUsuario.run(c.nome, c.email, hash).lastInsertRowid);
    } catch (e) {
      devolver.run(c.token_hash, c.id); // o convite continua valendo
      if (e.errcode === 2067) return res.status(409).json({ erro: 'Já existe uma conta com este e-mail. Fale com o responsável pela sua conta.' });
      throw e;
    }
    try {
      garantirConta(plataforma, { id: usuarioId, nome: c.nome, origem: 'manual' }, agora);
      try { semearTemplates(db, plataforma, usuarioId); } catch (e) { logger?.erro('semear_templates_falhou', { erro: e }); }
      const pag = pagamento.get(c.id);
      const periodo = pag?.referencia_dias ?? c.duracao_dias;
      const venceEm = c.vence_em ?? (pag && periodo ? somarDias(pag.recebido_em, periodo) : null);
      plataforma.prepare('UPDATE contas SET plano_nome = ?, valor_centavos = ?, duracao_dias = ?, vence_em = ? WHERE id = ?').run(c.plano_nome, c.valor_centavos, c.duracao_dias, venceEm, usuarioId);
      plataforma.prepare('UPDATE uso_conta SET limite = ?, atualizado_em = ? WHERE conta_id = ?').run(c.limite, agora.toISOString(), usuarioId);
      plataforma.prepare('UPDATE pagamentos_manuais SET conta_id = ? WHERE convite_id = ? AND conta_id IS NULL').run(usuarioId, c.id);
      concluir.run(usuarioId, c.id);
      plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)').run(agora.toISOString(), 'sistema', 'convite_aceito', usuarioId, `convite ${c.id}`);
    } catch (e) {
      logger?.erro('convite_aplicar_falhou', { erro: e }); // a conta existe; a reconciliação e o Super ADM completam o contrato
      concluir.run(usuarioId, c.id);
    }
    return res.status(201).json({ ok: true });
  });

  return router;
}
