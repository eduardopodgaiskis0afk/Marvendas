import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import {
  DADOS_FICTICIOS, FORMATOS_DATA, LIMITE_COM_IMAGEM, LIMITE_SEM_IMAGEM, VARIAVEIS, finalidadeValida, listaPadroes, renderizar, resolverTemplate, rotuloFinalidade, validarConteudo,
} from '../lib/templates.js';
import { lerConfig } from '../lib/config-conta.js';

// Modelos de mensagem da empresa (só o admin). Toda consulta filtra pela empresa da sessão; id de outra empresa = 404.
// Finalidade e plano de um modelo não mudam depois de criado (é outro modelo): só texto, imagem e ativo.
const ID = /^\d{1,15}$/;
const ehObjeto = (c) => c !== null && typeof c === 'object' && !Array.isArray(c);

const paraApi = (l) => ({
  id: l.id, finalidade: l.finalidade, rotuloFinalidade: rotuloFinalidade(l.finalidade), produtoId: l.produto_id, conteudo: l.conteudo,
  comImagem: l.com_imagem === 1, ativo: l.ativo === 1, versao: l.versao,
});

export function rotasTemplates(db, sessoes) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);
  router.use(exigirPermissao('templates:gerenciar'));

  const listar = db.prepare('SELECT * FROM templates_mensagem WHERE owner_id = ? ORDER BY finalidade, produto_id');
  const buscar = db.prepare('SELECT * FROM templates_mensagem WHERE id = ? AND owner_id = ?');
  const planoDaConta = db.prepare('SELECT id FROM produtos WHERE id = ? AND owner_id = ? AND arquivado_em IS NULL');
  const inserir = db.prepare('INSERT INTO templates_mensagem (owner_id, finalidade, produto_id, conteudo, com_imagem, ativo) VALUES (?, ?, ?, ?, ?, ?)');
  const atualizar = db.prepare(
    `UPDATE templates_mensagem SET conteudo = ?, com_imagem = ?, ativo = ?, versao = versao + 1, atualizado_em = CURRENT_TIMESTAMP
      WHERE id = ? AND owner_id = ? AND versao = ?`
  );
  const remover = db.prepare('DELETE FROM templates_mensagem WHERE id = ? AND owner_id = ?');

  router.get('/', (req, res) => res.json({
    templates: listar.all(req.usuario.contaId).map(paraApi),
    padroes: listaPadroes(),
    variaveis: VARIAVEIS,
    limites: { comImagem: LIMITE_COM_IMAGEM, semImagem: LIMITE_SEM_IMAGEM },
    formatosData: FORMATOS_DATA,
    formatoDataPadrao: lerConfig(db, req.usuario.contaId).formato_data,
  }));

  // Prévia: valida do mesmo jeito que o salvar e monta o texto com dados fictícios.
  router.post('/previa', (req, res) => {
    const c = ehObjeto(req.body) ? req.body : {};
    if (c.comImagem !== undefined && typeof c.comImagem !== 'boolean') return res.status(400).json({ erro: 'Com imagem deve ser sim ou não.' });
    const cfg = lerConfig(db, req.usuario.contaId);
    const formatoData = c.formatoData ?? cfg.formato_data;
    if (!FORMATOS_DATA.includes(formatoData)) return res.status(400).json({ erro: 'Formato de data inválido.' });
    const comImagem = c.comImagem === true;
    const v = validarConteudo(c.conteudo, { comImagem });
    if (v.erro) return res.status(400).json({ erro: v.erro });
    const texto = renderizar(c.conteudo, { ...DADOS_FICTICIOS, empresa: cfg.nome_empresa ?? DADOS_FICTICIOS.empresa }, { formatoData });
    return res.json({ texto, tamanho: texto.length, piorCaso: v.piorCaso, limite: comImagem ? LIMITE_COM_IMAGEM : LIMITE_SEM_IMAGEM });
  });

  // Qual modelo valeria para (finalidade, plano): o do plano, o da conta ou o padrão do sistema.
  router.get('/resolver', (req, res) => {
    const { finalidade, produtoId } = req.query;
    if (!finalidadeValida(finalidade)) return res.status(400).json({ erro: 'Finalidade inválida.' });
    if (produtoId !== undefined && !ID.test(String(produtoId))) return res.status(400).json({ erro: 'Plano inválido.' });
    return res.json(resolverTemplate(db, req.usuario.contaId, finalidade, produtoId === undefined ? null : Number(produtoId)));
  });

  router.post('/', (req, res) => {
    if (!ehObjeto(req.body)) return res.status(400).json({ erro: 'Envie os dados do modelo.' });
    const { finalidade, produtoId = null, conteudo, comImagem = false, ativo = true } = req.body;
    if (!finalidadeValida(finalidade)) return res.status(400).json({ erro: 'Finalidade inválida.' });
    if (typeof comImagem !== 'boolean' || typeof ativo !== 'boolean') return res.status(400).json({ erro: 'Com imagem e ativo devem ser sim ou não.' });
    if (produtoId !== null && (!Number.isSafeInteger(produtoId) || !planoDaConta.get(produtoId, req.usuario.contaId))) return res.status(400).json({ erro: 'Plano inválido.' });
    const v = validarConteudo(conteudo, { comImagem });
    if (v.erro) return res.status(400).json({ erro: v.erro });
    try {
      const info = inserir.run(req.usuario.contaId, finalidade, produtoId, conteudo, comImagem ? 1 : 0, ativo ? 1 : 0);
      return res.status(201).json(paraApi(buscar.get(Number(info.lastInsertRowid), req.usuario.contaId)));
    } catch (e) {
      if (e.errcode === 2067) return res.status(409).json({ erro: 'Já existe um modelo para esta finalidade e este plano. Edite o existente.' });
      throw e;
    }
  });

  router.put('/:id', (req, res) => {
    const atual = ID.test(req.params.id) ? buscar.get(Number(req.params.id), req.usuario.contaId) : undefined;
    if (!atual) return res.status(404).json({ erro: 'Modelo não encontrado.' });
    if (!ehObjeto(req.body)) return res.status(400).json({ erro: 'Envie os dados do modelo.' });
    const { conteudo, comImagem = atual.com_imagem === 1, ativo = atual.ativo === 1, versao } = req.body;
    if (!Number.isSafeInteger(versao) || versao < 1) return res.status(400).json({ erro: 'Informe a versão do modelo que você está vendo.' });
    if (typeof comImagem !== 'boolean' || typeof ativo !== 'boolean') return res.status(400).json({ erro: 'Com imagem e ativo devem ser sim ou não.' });
    const v = validarConteudo(conteudo, { comImagem });
    if (v.erro) return res.status(400).json({ erro: v.erro });
    const info = atualizar.run(conteudo, comImagem ? 1 : 0, ativo ? 1 : 0, atual.id, req.usuario.contaId, versao);
    if (Number(info.changes) === 0) return res.status(409).json({ erro: 'Este modelo foi alterado por outra pessoa. Os dados foram atualizados.', template: paraApi(buscar.get(atual.id, req.usuario.contaId)) });
    return res.json(paraApi(buscar.get(atual.id, req.usuario.contaId)));
  });

  router.delete('/:id', (req, res) => {
    const info = ID.test(req.params.id) ? remover.run(Number(req.params.id), req.usuario.contaId) : { changes: 0 };
    return Number(info.changes) === 0 ? res.status(404).json({ erro: 'Modelo não encontrado.' }) : res.status(204).end();
  });

  return router;
}
