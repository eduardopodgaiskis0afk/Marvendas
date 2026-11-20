import express from 'express';
import { exigirPermissao } from '../permissoes.js';

const VALOR_MAX_CENTAVOS = 99_999_999; // R$ 999.999,99
const DIAS_MAX = 3650;

// Valida o corpo de criação/edição. Devolve { dados } ou { erro }.
// O servidor é quem decide: o front só ajuda o usuário a digitar.
export function validarProduto(corpo) {
  const { nome, valorCentavos, diasValidade = null } = corpo ?? {};

  if (typeof nome !== 'string' || nome.trim().length === 0 || nome.trim().length > 80) {
    return { erro: 'Informe o nome do produto (até 80 caracteres).' };
  }
  if (!Number.isSafeInteger(valorCentavos) || valorCentavos < 0 || valorCentavos > VALOR_MAX_CENTAVOS) {
    return { erro: 'Informe um valor válido.' };
  }
  if (diasValidade !== null && (!Number.isSafeInteger(diasValidade) || diasValidade < 1 || diasValidade > DIAS_MAX)) {
    return { erro: 'Os dias de validade devem ser um número inteiro entre 1 e 3650.' };
  }
  return { dados: { nome: nome.trim(), valorCentavos, diasValidade } };
}

const paraApi = (linha) => ({
  id: linha.id,
  nome: linha.nome,
  valorCentavos: linha.valor_centavos,
  diasValidade: linha.dias_validade,
});

// Toda query filtra por owner_id (= a CONTA do usuário logado): ninguém enxerga nem altera produto de outra conta.
// "Remover" arquiva (arquivado_em): clientes e cobranças antigas continuam apontando para ele.
export function rotasProdutos(db, sessoes) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  const listar = db.prepare(
    'SELECT * FROM produtos WHERE owner_id = ? AND arquivado_em IS NULL ORDER BY id DESC'
  );
  const buscar = db.prepare('SELECT * FROM produtos WHERE id = ? AND owner_id = ? AND arquivado_em IS NULL');
  const inserir = db.prepare(
    'INSERT INTO produtos (owner_id, nome, valor_centavos, dias_validade) VALUES (?, ?, ?, ?)'
  );
  const atualizar = db.prepare(
    'UPDATE produtos SET nome = ?, valor_centavos = ?, dias_validade = ? WHERE id = ? AND owner_id = ? AND arquivado_em IS NULL'
  );
  const arquivar = db.prepare(
    "UPDATE produtos SET arquivado_em = CURRENT_TIMESTAMP WHERE id = ? AND owner_id = ? AND arquivado_em IS NULL"
  );

  // Id inválido (não numérico) responde 404 igual a "não existe", sem vazar nada
  router.param('id', (req, res, next, id) => {
    if (!/^\d{1,15}$/.test(id)) return res.status(404).json({ erro: 'Produto não encontrado.' });
    req.produtoId = Number(id);
    return next();
  });

  router.get('/', exigirPermissao('produtos:ler'), (req, res) => {
    res.json(listar.all(req.usuario.contaId).map(paraApi));
  });

  router.post('/', exigirPermissao('produtos:escrever'), (req, res) => {
    const { dados, erro } = validarProduto(req.body);
    if (erro) return res.status(400).json({ erro });
    const info = inserir.run(req.usuario.contaId, dados.nome, dados.valorCentavos, dados.diasValidade);
    return res.status(201).json(paraApi(buscar.get(Number(info.lastInsertRowid), req.usuario.contaId)));
  });

  router.put('/:id', exigirPermissao('produtos:escrever'), (req, res) => {
    const { dados, erro } = validarProduto(req.body);
    if (erro) return res.status(400).json({ erro });
    const info = atualizar.run(dados.nome, dados.valorCentavos, dados.diasValidade, req.produtoId, req.usuario.contaId);
    if (info.changes === 0) return res.status(404).json({ erro: 'Produto não encontrado.' });
    return res.json(paraApi(buscar.get(req.produtoId, req.usuario.contaId)));
  });

  router.delete('/:id', exigirPermissao('produtos:escrever'), (req, res) => {
    const info = arquivar.run(req.produtoId, req.usuario.contaId);
    if (info.changes === 0) return res.status(404).json({ erro: 'Produto não encontrado.' });
    return res.status(204).end();
  });

  return router;
}
