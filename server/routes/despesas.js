import express from 'express';
import { exigirPermissao } from '../permissoes.js';

// Despesas do comprador (lançamento mínimo). Só o admin da conta; o dono vem da sessão, nunca do corpo.
export const CATEGORIAS = Object.freeze(['servidor', 'marketing', 'taxas', 'pessoal', 'outros']);
const VALOR_MAX = 1_000_000_000;

// 'YYYY-MM-DD' que existe de verdade no calendário (2026-02-30 não passa)
function dataValida(texto) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const [a, m, d] = texto.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).toISOString().slice(0, 10) === texto;
}

export function rotasDespesas(db, sessoes, { relogio = () => new Date() } = {}) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  const listar = db.prepare(
    `SELECT id, descricao, valor_centavos AS valorCentavos, data, categoria FROM despesas
      WHERE owner_id = ? AND excluida_em IS NULL ORDER BY data DESC, id DESC LIMIT 500`
  );
  const inserir = db.prepare('INSERT INTO despesas (owner_id, descricao, valor_centavos, data, categoria) VALUES (?, ?, ?, ?, ?)');
  const excluir = db.prepare('UPDATE despesas SET excluida_em = ? WHERE id = ? AND owner_id = ? AND excluida_em IS NULL');

  router.param('id', (req, res, next, id) => {
    if (!/^\d{1,15}$/.test(id)) return res.status(404).json({ erro: 'Despesa não encontrada.' });
    req.despesaId = Number(id);
    return next();
  });

  router.get('/', exigirPermissao('despesas:ler'), (req, res) => res.json(listar.all(req.usuario.contaId).map((d) => ({ ...d }))));

  router.post('/', exigirPermissao('despesas:escrever'), (req, res) => {
    const { descricao, valorCentavos, data, categoria } = req.body ?? {};
    const texto = typeof descricao === 'string' ? descricao.trim() : '';
    if (texto.length < 1 || texto.length > 120) return res.status(400).json({ erro: 'Informe a descrição (até 120 caracteres).' });
    if (!Number.isInteger(valorCentavos) || valorCentavos <= 0 || valorCentavos > VALOR_MAX) return res.status(400).json({ erro: 'Informe um valor válido, maior que zero.' });
    if (!dataValida(data)) return res.status(400).json({ erro: 'Informe uma data válida.' });
    if (!CATEGORIAS.includes(categoria)) return res.status(400).json({ erro: 'Escolha uma categoria da lista.' });
    const id = Number(inserir.run(req.usuario.contaId, texto, valorCentavos, data, categoria).lastInsertRowid);
    return res.status(201).json({ id, descricao: texto, valorCentavos, data, categoria });
  });

  router.delete('/:id', exigirPermissao('despesas:escrever'), (req, res) => {
    const info = excluir.run(relogio().toISOString(), req.despesaId, req.usuario.contaId);
    if (info.changes === 0) return res.status(404).json({ erro: 'Despesa não encontrada.' });
    return res.status(204).end();
  });

  return router;
}
