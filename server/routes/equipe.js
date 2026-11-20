import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { validarNovaConta } from '../lib/conta.js';

export const MAX_OPERADORES = 20;

const paraIso = (s) => (s ? `${s.replace(' ', 'T')}Z` : null);
const paraApi = (l) => ({ id: l.id, nome: l.nome, email: l.email, papel: l.papel, criadoEm: paraIso(l.criado_em) });

// Equipe da conta: só o admin cria/lista/remove operadores, e só os da PRÓPRIA conta.
// Papel e conta nunca vêm do corpo da requisição (sempre 'operador' e a conta do admin logado).
export function rotasEquipe(db, sessoes, { hashSenha }) {
  const router = express.Router();
  router.use(sessoes.exigirLogin, exigirPermissao('equipe:gerenciar'));

  const listar = db.prepare(
    "SELECT id, nome, email, papel, criado_em FROM usuarios WHERE conta_id = ? AND papel = 'operador' ORDER BY id DESC"
  );
  const contar = db.prepare("SELECT count(*) AS n FROM usuarios WHERE conta_id = ? AND papel = 'operador'");
  const buscar = db.prepare('SELECT id, nome, email, papel, criado_em FROM usuarios WHERE id = ?');
  const inserir = db.prepare(
    "INSERT INTO usuarios (nome, email, senha_hash, papel, conta_id) VALUES (?, ?, ?, 'operador', ?)"
  );
  // Só apaga operador da própria conta: admin (inclusive o próprio) nunca é alvo desta rota
  const remover = db.prepare("DELETE FROM usuarios WHERE id = ? AND conta_id = ? AND papel = 'operador'");

  router.param('id', (req, res, next, id) => {
    if (!/^\d{1,15}$/.test(id)) return res.status(404).json({ erro: 'Operador não encontrado.' });
    req.operadorId = Number(id);
    return next();
  });

  router.get('/', (req, res) => {
    res.json(listar.all(req.usuario.contaId).map(paraApi));
  });

  router.post('/', async (req, res) => {
    const { dados, erro } = validarNovaConta(req.body);
    if (erro) return res.status(400).json({ erro });
    if (contar.get(req.usuario.contaId).n >= MAX_OPERADORES) {
      return res.status(400).json({ erro: `Limite de ${MAX_OPERADORES} operadores por conta.` });
    }

    const senhaHash = await hashSenha(dados.senha);
    try {
      const info = inserir.run(dados.nome, dados.email, senhaHash, req.usuario.contaId);
      return res.status(201).json(paraApi(buscar.get(Number(info.lastInsertRowid))));
    } catch (e) {
      // Quem chega aqui já é admin autenticado, então avisar que o e-mail está em uso é aceitável
      if (e.errcode === 2067 /* SQLITE_CONSTRAINT_UNIQUE */) {
        return res.status(409).json({ erro: 'Este e-mail já está em uso.' });
      }
      throw e;
    }
  });

  router.delete('/:id', (req, res) => {
    const info = remover.run(req.operadorId, req.usuario.contaId);
    if (info.changes === 0) return res.status(404).json({ erro: 'Operador não encontrado.' });
    // Sessões do operador somem junto (ON DELETE CASCADE): o cookie dele para de valer na hora
    return res.status(204).end();
  });

  return router;
}
