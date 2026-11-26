import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { hoje } from '../lib/datas.js';
import { criarEdicaoContratacoes } from '../services/contratacao-edicao.js';
import { STATUS_VALIDOS, contratacaoParaApi, criarServicoContratacoes, interpretarContratacao, montarPrevia } from '../services/contratacoes.js';

// Contratações = os serviços de cada cliente, com regras próprias. Toda consulta filtra pela empresa da sessão
// (nunca por id vindo do corpo). Montado em /api: cada rota declara o próprio login e permissão, para não
// interceptar as rotas montadas depois.
const ID = /^\d{1,15}$/;
const QUANTIDADE_PADRAO = 6;

export function rotasContratacoes(db, sessoes, { relogio = () => new Date() } = {}) {
  const router = express.Router();
  const servico = criarServicoContratacoes(db);
  const edicao = criarEdicaoContratacoes(db);
  const clienteVivo = db.prepare('SELECT id FROM clientes WHERE id = ? AND owner_id = ? AND excluido_em IS NULL AND anonimizado_em IS NULL');
  const planoAtivo = db.prepare('SELECT * FROM produtos WHERE id = ? AND owner_id = ? AND arquivado_em IS NULL');
  const logado = sessoes.exigirLogin;

  // Plano-modelo opcional: se vier um produtoId, ele precisa ser da empresa e estar ativo.
  function lerPlano(corpo, dono) {
    if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo) || corpo.produtoId === undefined || corpo.produtoId === null) return { produto: null };
    if (!Number.isSafeInteger(corpo.produtoId) || corpo.produtoId < 1) return { erro: 'Plano inválido.' };
    const produto = planoAtivo.get(corpo.produtoId, dono);
    return produto ? { produto } : { erro: 'Plano inválido.' };
  }

  function interpretar(req, res) {
    const dono = req.usuario.contaId;
    const { produto, erro: erroPlano } = lerPlano(req.body, dono);
    if (erroPlano) { res.status(400).json({ erro: erroPlano }); return null; }
    const r = interpretarContratacao(req.body, { produto, hojeData: hoje(relogio()) });
    if (r.erro) { res.status(400).json({ erro: r.erro }); return null; }
    return r.dados;
  }

  router.post('/contratacoes/previa', logado, exigirPermissao('contratacoes:escrever'), (req, res) => {
    const q = req.body?.quantidade;
    if (q !== undefined && !(Number.isInteger(q) && q >= 1 && q <= 24)) return res.status(400).json({ erro: 'A quantidade da prévia deve ser de 1 a 24.' });
    const dados = interpretar(req, res);
    if (!dados) return undefined;
    return res.json(montarPrevia(dados, q ?? QUANTIDADE_PADRAO));
  });

  router.get('/contratacoes', logado, exigirPermissao('contratacoes:ler'), (req, res) => {
    const { status, clienteId } = req.query;
    if (status !== undefined && !STATUS_VALIDOS.includes(status)) return res.status(400).json({ erro: 'Situação inválida.' });
    if (clienteId !== undefined && !ID.test(String(clienteId))) return res.status(400).json({ erro: 'Cliente inválido.' });
    const hojeData = hoje(relogio());
    const linhas = servico.listar(req.usuario.contaId, { status, clienteId: clienteId === undefined ? undefined : Number(clienteId) });
    return res.json(linhas.map((k) => contratacaoParaApi(k, hojeData)));
  });

  router.get('/contratacoes/:id', logado, exigirPermissao('contratacoes:ler'), (req, res) => {
    const k = ID.test(req.params.id) ? servico.porId(req.usuario.contaId, Number(req.params.id)) : undefined;
    if (!k) return res.status(404).json({ erro: 'Serviço não encontrado.' });
    return res.json(contratacaoParaApi(k, hoje(relogio())));
  });

  // Quatro operações com o mesmo contorno: erro (com o estado atual no 409) ou { contratacao, cobranca? }
  const responder = (res, r) => {
    const hojeData = hoje(relogio());
    if (r.erro) return res.status(r.status).json({ erro: r.erro, ...(r.atual && { contratacao: contratacaoParaApi(r.atual, hojeData) }) });
    return res.json({ contratacao: contratacaoParaApi(r.k, hojeData), ...(r.cobranca && { cobranca: r.cobranca }) });
  };
  const idValido = (req, res) => {
    if (ID.test(req.params.id)) return true;
    res.status(404).json({ erro: 'Serviço não encontrado.' });
    return false;
  };

  router.patch('/contratacoes/:id', logado, exigirPermissao('contratacoes:escrever'), (req, res) => {
    if (!idValido(req, res)) return undefined;
    return responder(res, edicao.alterar(req.usuario.contaId, Number(req.params.id), req.body, req.usuario.id, relogio()));
  });
  for (const acao of ['suspender', 'reativar', 'cancelar']) {
    router.post(`/contratacoes/:id/${acao}`, logado, exigirPermissao('contratacoes:escrever'), (req, res) => {
      if (!idValido(req, res)) return undefined;
      return responder(res, edicao[acao](req.usuario.contaId, Number(req.params.id), req.body, req.usuario.id, relogio()));
    });
  }
  router.post('/contratacoes/:id/pagamento', logado, exigirPermissao('clientes:renovar'), (req, res) => {
    if (!idValido(req, res)) return undefined;
    return responder(res, edicao.registrarPagamento(req.usuario.contaId, Number(req.params.id), req.body, req.usuario.id, relogio()));
  });
  router.get('/contratacoes/:id/historico', logado, exigirPermissao('contratacoes:ler'), (req, res) => {
    const h = ID.test(req.params.id) ? edicao.historico(req.usuario.contaId, Number(req.params.id)) : null;
    return h ? res.json(h) : res.status(404).json({ erro: 'Serviço não encontrado.' });
  });
  router.get('/contratacoes/:id/cobrancas', logado, exigirPermissao('financeiro:ler'), (req, res) => {
    const c = ID.test(req.params.id) ? edicao.cobrancas(req.usuario.contaId, Number(req.params.id)) : null;
    return c ? res.json(c) : res.status(404).json({ erro: 'Serviço não encontrado.' });
  });

  router.get('/clientes/:id/contratacoes', logado, exigirPermissao('contratacoes:ler'), (req, res) => {
    const dono = req.usuario.contaId;
    if (!ID.test(req.params.id) || !clienteVivo.get(Number(req.params.id), dono)) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    const hojeData = hoje(relogio());
    return res.json(servico.doCliente(dono, Number(req.params.id)).map((k) => contratacaoParaApi(k, hojeData)));
  });

  router.post('/clientes/:id/contratacoes', logado, exigirPermissao('contratacoes:escrever'), (req, res) => {
    const dono = req.usuario.contaId;
    if (!ID.test(req.params.id) || !clienteVivo.get(Number(req.params.id), dono)) return res.status(404).json({ erro: 'Cliente não encontrado.' });
    const dados = interpretar(req, res);
    if (!dados) return undefined;
    const r = servico.criar(dono, Number(req.params.id), dados, req.usuario.id, relogio());
    if (r.duplicada) return res.status(409).json({ erro: 'Este serviço já foi adicionado a este cliente (mesmos dados).', contratacaoId: r.duplicada });
    return res.status(201).json(contratacaoParaApi(servico.porId(dono, r.id), hoje(relogio())));
  });

  return router;
}
