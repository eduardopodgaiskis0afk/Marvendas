import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { rotuloFinalidade } from '../lib/templates.js';

// O6: histórico de envios por mensagem, reprocessar falha, envios agendados (listar, cancelar, tentar de novo). Só o admin.
// Cada mensagem mostra as ETAPAS reais: solicitada (criada), aceita pelo provedor (enviada), entregue e lida (vêm do webhook do
// provedor; só aparecem se ele informar) ou falhou/bloqueada com o motivo. O TEXTO das mensagens nunca é devolvido (nem é guardado,
// exceto o de envio agendado, cifrado, que também não sai daqui).
const ID = /^\d{1,15}$/;
const LIMITE = 50;
const FILTROS = {
  LIDA: "o.lida_em IS NOT NULL",
  ENTREGUE: "o.entregue_em IS NOT NULL AND o.lida_em IS NULL",
  ACEITA: "o.estado = 'ENVIADA' AND o.entregue_em IS NULL AND o.lida_em IS NULL",
  FALHOU: "o.estado = 'FALHOU'",
  BLOQUEADA: "o.estado = 'BLOQUEADA'",
  PENDENTE: "o.estado = 'PENDENTE'",
  CANCELADA: "o.estado = 'CANCELADA_INTERRUPTOR'",
};
const AUTOMATICAS = ['AVISO', 'CONFIRMACAO'];
const paraIso = (s) => (s ? (s.includes('T') ? s : `${s.replace(' ', 'T')}Z`) : null);

export function etapaDaMensagem(o) {
  if (o.lida_em) return 'LIDA';
  if (o.entregue_em) return 'ENTREGUE';
  if (o.estado === 'ENVIADA') return 'ACEITA';
  if (o.estado === 'CANCELADA_INTERRUPTOR') return 'CANCELADA';
  return o.estado; // PENDENTE | FALHOU | BLOQUEADA
}

export function rotasHistoricoMensagens(db, sessoes, { limitadores, relogio = () => new Date() }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('mensagens:enviar'));
  const limite = limitadores?.alterar ? [limitadores.alterar] : [];

  router.get('/', (req, res) => {
    const dono = req.usuario.contaId;
    const { etapa, clienteId, pagina = '1' } = req.query;
    if (etapa !== undefined && !(typeof etapa === 'string' && Object.hasOwn(FILTROS, etapa))) return res.status(400).json({ erro: 'Situação inválida.' });
    if (clienteId !== undefined && !(typeof clienteId === 'string' && ID.test(clienteId))) return res.status(400).json({ erro: 'Cliente inválido.' });
    if (!(typeof pagina === 'string' && /^\d{1,6}$/.test(pagina) && Number(pagina) >= 1)) return res.status(400).json({ erro: 'Página inválida.' });
    const onde = ['o.owner_id = ?'];
    const args = [dono];
    if (etapa) onde.push(FILTROS[etapa]);
    if (clienteId) { onde.push('o.cliente_id = ?'); args.push(Number(clienteId)); }
    const base = `FROM mensagens_outbox o JOIN clientes c ON c.id = o.cliente_id AND c.owner_id = o.owner_id
                  LEFT JOIN contratacoes k ON k.id = o.contratacao_id AND k.owner_id = o.owner_id WHERE ${onde.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) AS n ${base}`).get(...args).n;
    const linhas = db.prepare(`SELECT o.*, c.nome AS cliente_nome, c.anonimizado_em, k.nome_servico ${base} ORDER BY o.id DESC LIMIT ? OFFSET ?`).all(...args, LIMITE, (Number(pagina) - 1) * LIMITE);
    return res.json({
      itens: linhas.map((o) => ({
        id: o.id, clienteId: o.cliente_id, clienteNome: o.anonimizado_em ? 'Cliente removido' : o.cliente_nome, servico: o.nome_servico ?? null,
        tipo: o.tipo, automatica: AUTOMATICAS.includes(o.tipo), finalidade: o.finalidade, rotuloFinalidade: rotuloFinalidade(o.finalidade),
        etapa: etapaDaMensagem(o), motivo: o.motivo, comImagem: o.com_imagem === 1,
        solicitadaEm: paraIso(o.criada_em), aceitaEm: o.estado === 'ENVIADA' ? paraIso(o.enviada_em) : null, entregueEm: paraIso(o.entregue_em), lidaEm: paraIso(o.lida_em),
        reprocessadaEm: paraIso(o.reprocessada_em),
        podeReprocessar: o.estado === 'FALHOU' && AUTOMATICAS.includes(o.tipo) && o.reprocessada_em === null,
      })),
      total,
      porPagina: LIMITE,
    });
  });

  // Aviso AUTOMÁTICO que esgotou as tentativas: as falhas dele deixam de contar e a régua tenta de novo na próxima passada (com todas
  // as guardas; só se aquele aviso ainda for o do dia). Mensagem MANUAL não guarda o texto: envia-se de novo pela ficha do cliente.
  router.post('/:id/reprocessar', ...limite, (req, res) => {
    if (!ID.test(req.params.id)) return res.status(404).json({ erro: 'Mensagem não encontrada.' });
    const o = db.prepare('SELECT * FROM mensagens_outbox WHERE id = ? AND owner_id = ?').get(Number(req.params.id), req.usuario.contaId);
    if (!o) return res.status(404).json({ erro: 'Mensagem não encontrada.' });
    if (o.estado !== 'FALHOU') return res.status(409).json({ erro: 'Só mensagens que falharam podem ser reprocessadas.' });
    if (!AUTOMATICAS.includes(o.tipo)) return res.status(409).json({ erro: 'O texto de mensagens manuais não é guardado. Envie de novo pela ficha do cliente.', codigo: 'MANUAL' });
    const r = db.prepare("UPDATE mensagens_outbox SET reprocessada_em = ? WHERE owner_id = ? AND cobranca_id IS ? AND tipo = ? AND finalidade = ? AND vencimento_ref IS ? AND estado = 'FALHOU' AND reprocessada_em IS NULL")
      .run(relogio().toISOString(), o.owner_id, o.cobranca_id, o.tipo, o.finalidade, o.vencimento_ref);
    return res.json({ ok: true, liberadas: Number(r.changes) });
  });

  // ── agendadas ──
  router.get('/agendadas', (req, res) => {
    const linhas = db.prepare(`SELECT a.id, a.cliente_id, c.nome AS cliente_nome, c.anonimizado_em, k.nome_servico, a.finalidade, a.agendada_para, a.estado, a.motivo, a.outbox_id, a.criada_em, a.processada_em,
        (a.texto_cifrado IS NOT NULL) AS tem_texto
      FROM mensagens_agendadas a JOIN clientes c ON c.id = a.cliente_id AND c.owner_id = a.owner_id
      LEFT JOIN contratacoes k ON k.id = a.contratacao_id AND k.owner_id = a.owner_id
      WHERE a.owner_id = ? ORDER BY CASE WHEN a.estado = 'AGENDADA' THEN 0 ELSE 1 END, a.agendada_para DESC, a.id DESC LIMIT 200`).all(req.usuario.contaId);
    return res.json({
      itens: linhas.map((a) => ({
        id: a.id, clienteId: a.cliente_id, clienteNome: a.anonimizado_em ? 'Cliente removido' : a.cliente_nome, servico: a.nome_servico ?? null,
        finalidade: a.finalidade, rotuloFinalidade: rotuloFinalidade(a.finalidade), agendadaPara: a.agendada_para, estado: a.estado, motivo: a.motivo,
        outboxId: a.outbox_id, criadaEm: a.criada_em, processadaEm: a.processada_em,
        podeCancelar: a.estado === 'AGENDADA', podeTentarDeNovo: (a.estado === 'FALHOU' || a.estado === 'BLOQUEADA') && a.tem_texto === 1,
      })),
    });
  });

  const agendada = (req) => (ID.test(req.params.id) ? db.prepare('SELECT * FROM mensagens_agendadas WHERE id = ? AND owner_id = ?').get(Number(req.params.id), req.usuario.contaId) : null);

  router.post('/agendadas/:id/cancelar', ...limite, (req, res) => {
    const a = agendada(req);
    if (!a) return res.status(404).json({ erro: 'Envio agendado não encontrado.' });
    const r = db.prepare("UPDATE mensagens_agendadas SET estado = 'CANCELADA', motivo = 'CANCELADA_PELO_ADMIN', texto_cifrado = NULL, processada_em = ? WHERE id = ? AND estado = 'AGENDADA'").run(relogio().toISOString(), a.id);
    if (r.changes === 0) return res.status(409).json({ erro: a.estado === 'PROCESSANDO' ? 'Este envio está saindo agora e não pode mais ser cancelado.' : 'Só envios ainda agendados podem ser cancelados.' });
    return res.json({ ok: true });
  });

  // Falhou ou foi bloqueado (ex.: WhatsApp desligado na hora): volta para a fila AGORA (o envio respeita a janela e todas as guardas).
  router.post('/agendadas/:id/tentar-de-novo', ...limite, (req, res) => {
    const a = agendada(req);
    if (!a) return res.status(404).json({ erro: 'Envio agendado não encontrado.' });
    const r = db.prepare("UPDATE mensagens_agendadas SET estado = 'AGENDADA', motivo = NULL, agendada_para = ?, processada_em = NULL WHERE id = ? AND estado IN ('FALHOU', 'BLOQUEADA') AND texto_cifrado IS NOT NULL")
      .run(relogio().toISOString(), a.id);
    if (r.changes === 0) return res.status(409).json({ erro: a.texto_cifrado === null && ['FALHOU', 'BLOQUEADA'].includes(a.estado) ? 'O texto deste envio já foi apagado (passaram 7 dias). Agende de novo pela ficha do cliente.' : 'Só envios que falharam ou foram bloqueados podem ser tentados de novo.' });
    return res.json({ ok: true });
  });

  return router;
}
