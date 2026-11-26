import express from 'express';
import { exigirPermissao, pode } from '../permissoes.js';
import { montarTexto } from '../lib/notificacoes.js';
import { lerConfig } from '../lib/config-conta.js';

// Notificações do painel da empresa. O banco guarda fatos; aqui o texto é montado com o fuso da empresa, o nome vem do cadastro
// (anonimizado = some) e o dinheiro só aparece para quem vê financeiro. Tudo filtra pela empresa da sessão.
const ID = /^\d{1,15}$/;
const LIMITE_PADRAO = 30;
const LIMITE_MAX = 100;

export function rotasNotificacoes(db, sessoes, { relogio = () => new Date() } = {}) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  const listar = db.prepare(
    `SELECT n.id, n.tipo, n.cliente_id, n.dados, n.criada_em, n.lida_em, c.nome AS cliente_nome, c.anonimizado_em
       FROM notificacoes_painel n LEFT JOIN clientes c ON c.id = n.cliente_id AND c.owner_id = n.owner_id
      WHERE n.owner_id = ? ORDER BY n.id DESC LIMIT ?`
  );
  const listarNaoLidas = db.prepare(
    `SELECT n.id, n.tipo, n.cliente_id, n.dados, n.criada_em, n.lida_em, c.nome AS cliente_nome, c.anonimizado_em
       FROM notificacoes_painel n LEFT JOIN clientes c ON c.id = n.cliente_id AND c.owner_id = n.owner_id
      WHERE n.owner_id = ? AND n.lida_em IS NULL ORDER BY n.id DESC LIMIT ?`
  );
  const contar = db.prepare('SELECT COUNT(*) AS n FROM notificacoes_painel WHERE owner_id = ? AND lida_em IS NULL');
  const existe = db.prepare('SELECT 1 FROM notificacoes_painel WHERE id = ? AND owner_id = ?');
  const marcar = db.prepare('UPDATE notificacoes_painel SET lida_em = ? WHERE id = ? AND owner_id = ? AND lida_em IS NULL');
  const marcarTodas = db.prepare('UPDATE notificacoes_painel SET lida_em = ? WHERE owner_id = ? AND lida_em IS NULL');

  router.get('/', exigirPermissao('notificacoes:ler'), (req, res) => {
    const dono = req.usuario.contaId;
    const { limite, naoLidas } = req.query;
    if (naoLidas !== undefined && !['1', 'true', '0', 'false'].includes(String(naoLidas))) return res.status(400).json({ erro: 'Filtro inválido.' });
    if (limite !== undefined && !(/^\d{1,3}$/.test(String(limite)) && Number(limite) >= 1 && Number(limite) <= LIMITE_MAX)) return res.status(400).json({ erro: `O limite deve ser de 1 a ${LIMITE_MAX}.` });
    const fuso = lerConfig(db, dono).fuso;
    const verDinheiro = pode(req.usuario.papel, 'financeiro:ler');
    const soNaoLidas = ['1', 'true'].includes(String(naoLidas));
    const linhas = (soNaoLidas ? listarNaoLidas : listar).all(dono, limite === undefined ? LIMITE_PADRAO : Number(limite));
    const itens = linhas.map((l) => {
      let dados;
      try { dados = JSON.parse(l.dados); } catch { dados = {}; }
      const nomeCliente = l.cliente_nome && !l.anonimizado_em ? l.cliente_nome : null;
      const { titulo, texto } = montarTexto({ tipo: l.tipo, dados }, { nomeCliente, fuso, verDinheiro });
      return { id: l.id, tipo: l.tipo, titulo, texto, criadaEm: l.criada_em, lida: l.lida_em !== null, clienteId: l.cliente_id };
    });
    return res.json({ itens, naoLidas: contar.get(dono).n });
  });

  // Barato: o sino consulta isto de tempos em tempos
  router.get('/contagem', exigirPermissao('notificacoes:ler'), (req, res) => res.json({ naoLidas: contar.get(req.usuario.contaId).n }));

  router.post('/lidas', exigirPermissao('notificacoes:marcar'), (req, res) => {
    const info = marcarTodas.run(relogio().toISOString(), req.usuario.contaId);
    return res.json({ marcadas: Number(info.changes) });
  });

  router.post('/:id/lida', exigirPermissao('notificacoes:marcar'), (req, res) => {
    const dono = req.usuario.contaId;
    if (!ID.test(req.params.id) || !existe.get(Number(req.params.id), dono)) return res.status(404).json({ erro: 'Notificação não encontrada.' });
    marcar.run(relogio().toISOString(), Number(req.params.id), dono); // já lida = continua lida (idempotente)
    return res.json({ ok: true });
  });

  return router;
}
