import express from 'express';
import { exigirPermissao } from '../permissoes.js';

// Despesas do comprador. Só o admin da conta; o dono vem da sessão, nunca do corpo.
// Sem vínculo = despesa GERAL da empresa; com cliente/serviço = custo associado (VINCULADA). Custos do plano nunca entram aqui.
export const CATEGORIAS = Object.freeze(['servidor', 'marketing', 'taxas', 'pessoal', 'outros', 'energia', 'agua', 'internet', 'aluguel', 'manutencao', 'equipamentos', 'geral']);
const VALOR_MAX = 1_000_000_000;
const DETALHES_MAX = 300;

// 'YYYY-MM-DD' que existe de verdade no calendário (2026-02-30 não passa)
function dataValida(texto) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const [a, m, d] = texto.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).toISOString().slice(0, 10) === texto;
}

const idOpcional = (v) => v === undefined || v === null || (Number.isInteger(v) && v > 0 && v <= 1e15);

export function rotasDespesas(db, sessoes, { relogio = () => new Date() } = {}) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  const SELECT = `SELECT d.id, d.descricao, d.valor_centavos AS valorCentavos, d.data, d.categoria, d.detalhes,
                         d.cliente_id AS clienteId, c.nome AS clienteNome, d.contratacao_id AS contratacaoId, k.nome_servico AS servicoNome,
                         CASE WHEN d.cliente_id IS NULL AND d.contratacao_id IS NULL THEN 'GERAL' ELSE 'VINCULADA' END AS tipo
                    FROM despesas d LEFT JOIN clientes c ON c.id = d.cliente_id LEFT JOIN contratacoes k ON k.id = d.contratacao_id`;
  const listar = db.prepare(`${SELECT} WHERE d.owner_id = ? AND d.excluida_em IS NULL ORDER BY d.data DESC, d.id DESC LIMIT 500`);
  const porId = db.prepare(`${SELECT} WHERE d.id = ?`);
  const inserir = db.prepare('INSERT INTO despesas (owner_id, descricao, valor_centavos, data, categoria, detalhes, cliente_id, contratacao_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const excluir = db.prepare('UPDATE despesas SET excluida_em = ? WHERE id = ? AND owner_id = ? AND excluida_em IS NULL');
  const buscarCliente = db.prepare('SELECT id FROM clientes WHERE id = ? AND owner_id = ? AND excluido_em IS NULL');
  const buscarServico = db.prepare('SELECT id, cliente_id AS clienteId FROM contratacoes WHERE id = ? AND owner_id = ?');

  router.param('id', (req, res, next, id) => {
    if (!/^\d{1,15}$/.test(id)) return res.status(404).json({ erro: 'Despesa não encontrada.' });
    req.despesaId = Number(id);
    return next();
  });

  router.get('/', exigirPermissao('despesas:ler'), (req, res) => res.json(listar.all(req.usuario.contaId).map((d) => ({ ...d }))));

  router.post('/', exigirPermissao('despesas:escrever'), (req, res) => {
    const { descricao, valorCentavos, data, categoria, detalhes } = req.body ?? {};
    let { clienteId, contratacaoId } = req.body ?? {};
    const texto = typeof descricao === 'string' ? descricao.trim() : '';
    if (texto.length < 1 || texto.length > 120) return res.status(400).json({ erro: 'Informe o nome da despesa (até 120 caracteres).' });
    if (!Number.isInteger(valorCentavos) || valorCentavos <= 0 || valorCentavos > VALOR_MAX) return res.status(400).json({ erro: 'Informe um valor válido, maior que zero.' });
    if (!dataValida(data)) return res.status(400).json({ erro: 'Informe uma data válida.' });
    if (!CATEGORIAS.includes(categoria)) return res.status(400).json({ erro: 'Escolha uma categoria da lista.' });
    let obs = null;
    if (detalhes !== undefined && detalhes !== null) {
      // eslint-disable-next-line no-control-regex
      if (typeof detalhes !== 'string' || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(detalhes)) return res.status(400).json({ erro: 'A descrição tem caracteres inválidos.' });
      obs = detalhes.trim() || null;
      if (obs && obs.length > DETALHES_MAX) return res.status(400).json({ erro: `A descrição pode ter até ${DETALHES_MAX} caracteres.` });
    }
    if (!idOpcional(clienteId) || !idOpcional(contratacaoId)) return res.status(400).json({ erro: 'Vínculo inválido.' });
    clienteId = clienteId ?? null;
    contratacaoId = contratacaoId ?? null;
    if (clienteId !== null && !buscarCliente.get(clienteId, req.usuario.contaId)) return res.status(400).json({ erro: 'Cliente não encontrado.' });
    if (contratacaoId !== null) {
      const s = buscarServico.get(contratacaoId, req.usuario.contaId);
      if (!s) return res.status(400).json({ erro: 'Serviço não encontrado.' });
      if (clienteId !== null && s.clienteId !== clienteId) return res.status(400).json({ erro: 'Este serviço não é deste cliente.' });
      clienteId = s.clienteId; // o serviço define o cliente
    }
    const id = Number(inserir.run(req.usuario.contaId, texto, valorCentavos, data, categoria, obs, clienteId, contratacaoId).lastInsertRowid);
    return res.status(201).json({ ...porId.get(id) });
  });

  router.delete('/:id', exigirPermissao('despesas:escrever'), (req, res) => {
    const info = excluir.run(relogio().toISOString(), req.despesaId, req.usuario.contaId);
    if (info.changes === 0) return res.status(404).json({ erro: 'Despesa não encontrada.' });
    return res.status(204).end();
  });

  return router;
}
