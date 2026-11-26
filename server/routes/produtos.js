import express from 'express';
import crypto from 'node:crypto';
import { exigirPermissao, pode } from '../permissoes.js';
import { sanitizarImagem } from '../lib/imagem.js';
import { MODALIDADES } from '../lib/recorrencia.js';
import { calcularLucro, validarCustos } from '../lib/custos.js';

const VALOR_MAX_CENTAVOS = 99_999_999; // R$ 999.999,99
const DIAS_MAX = 3650;

// Valida o corpo de criação/edição. Devolve { dados } ou { erro }.
// O servidor é quem decide: o front só ajuda o usuário a digitar.
export function validarProduto(corpo) {
  const { nome, valorCentavos, diasValidade = null, limiteTelas } = corpo ?? {};

  if (typeof nome !== 'string' || nome.trim().length === 0 || nome.trim().length > 80) {
    return { erro: 'Informe o nome do produto (até 80 caracteres).' };
  }
  if (!Number.isSafeInteger(valorCentavos) || valorCentavos < 0 || valorCentavos > VALOR_MAX_CENTAVOS) {
    return { erro: 'Informe um valor válido.' };
  }
  if (diasValidade !== null && (!Number.isSafeInteger(diasValidade) || diasValidade < 1 || diasValidade > DIAS_MAX)) {
    return { erro: 'Os dias de validade devem ser um número inteiro entre 1 e 3650.' };
  }
  // Limite de telas por plano: ausente = NÃO mexe (na edição mantém o que existe); null = sem limite; inteiro de 1 a 99.
  if (limiteTelas !== undefined && limiteTelas !== null && (!Number.isSafeInteger(limiteTelas) || limiteTelas < 1 || limiteTelas > 99)) {
    return { erro: 'O limite de telas deve ser um número inteiro de 1 a 99 (ou vazio para sem limite).' };
  }
  const padroes = lerPadroes(corpo);
  if (padroes.erro) return { erro: padroes.erro };
  const custos = validarCustos(corpo?.custos); // undefined = não mexe; lista = substitui
  if (custos.erro) return { erro: custos.erro };
  return { dados: { nome: nome.trim(), valorCentavos, diasValidade, limiteTelas, custos: custos.custos, ...padroes.padroes } };
}

// Padrões de recorrência do plano-modelo (opcionais). Só PREENCHEM serviços novos; nunca alteram os que já existem.
function lerPadroes(corpo) {
  const { modalidadePadrao = null, diaFixoPadrao = null, intervaloPadrao = null } = corpo ?? {};
  const vazio = { padroes: { modalidadePadrao: null, diaFixoPadrao: null, intervaloPadrao: null } };
  if (modalidadePadrao === null) {
    return diaFixoPadrao === null && intervaloPadrao === null ? vazio : { erro: 'Escolha a recorrência padrão antes de informar dia ou intervalo.' };
  }
  if (!MODALIDADES.includes(modalidadePadrao) || modalidadePadrao === 'PERSONALIZADA') return { erro: 'Recorrência padrão inválida.' };
  const inteiro = (v, a, b) => Number.isSafeInteger(v) && v >= a && v <= b;
  const usaDia = modalidadePadrao === 'DATA_FIXA_MENSAL' || modalidadePadrao === 'INTERVALO_MESES';
  const usaIntervalo = modalidadePadrao === 'INTERVALO_DIAS' || modalidadePadrao === 'INTERVALO_MESES';
  if (diaFixoPadrao !== null && (!usaDia || !inteiro(diaFixoPadrao, 1, 31))) return { erro: 'O dia fixo padrão deve estar entre 1 e 31 e só vale para recorrência mensal ou por meses.' };
  if (usaIntervalo) {
    const max = modalidadePadrao === 'INTERVALO_DIAS' ? DIAS_MAX : 24;
    if (!inteiro(intervaloPadrao, 1, max)) return { erro: `Informe o intervalo padrão (1 a ${max}).` };
  } else if (intervaloPadrao !== null) return { erro: 'O intervalo padrão só vale para recorrência por dias ou por meses.' };
  return { padroes: { modalidadePadrao, diaFixoPadrao: usaDia ? diaFixoPadrao : null, intervaloPadrao: usaIntervalo ? intervaloPadrao : null } };
}

// Clientes por plano todos veem; a receita (dinheiro) só quem tem permissão financeira. O id interno do arquivo nunca sai.
const paraApi = (linha, verDinheiro = true, custos = null) => ({
  id: linha.id,
  nome: linha.nome,
  valorCentavos: linha.valor_centavos,
  diasValidade: linha.dias_validade,
  modalidadePadrao: linha.modalidade_padrao,
  diaFixoPadrao: linha.dia_fixo_padrao,
  intervaloPadrao: linha.intervalo_padrao,
  limiteTelas: linha.limite_telas,
  temImagem: linha.imagem_arquivo_id !== null,
  clientes: linha.clientes,
  ...(verDinheiro && { receitaCentavos: linha.receita_centavos }),
  // custos e lucro: administrativo PRIVADO, só com permissão financeira (para os demais os campos nem existem)
  ...(verDinheiro && custos !== null && { custos, ...calcularLucro(linha.valor_centavos, custos) }),
});

const SELECT_PLANO = `SELECT p.*,
    (SELECT COUNT(*) FROM clientes c WHERE c.produto_id = p.id AND c.owner_id = p.owner_id AND c.excluido_em IS NULL) AS clientes,
    (SELECT COALESCE(SUM(b.valor_centavos), 0) FROM cobrancas b WHERE b.produto_id = p.id AND b.owner_id = p.owner_id AND b.estado = 'PAGA') AS receita_centavos
  FROM produtos p`;

// Toda query filtra por owner_id (= a CONTA do usuário logado): ninguém enxerga nem altera produto de outra conta.
// "Remover" arquiva (arquivado_em): clientes e cobranças antigas continuam apontando para ele.
export function rotasProdutos(db, sessoes) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  const listar = db.prepare(`${SELECT_PLANO} WHERE p.owner_id = ? AND p.arquivado_em IS NULL ORDER BY p.id DESC`);
  const buscar = db.prepare(`${SELECT_PLANO} WHERE p.id = ? AND p.owner_id = ? AND p.arquivado_em IS NULL`);
  const imagemDoPlano = db.prepare('SELECT imagem_arquivo_id AS arquivo FROM produtos WHERE id = ? AND owner_id = ? AND arquivado_em IS NULL');
  const lerArquivo = db.prepare('SELECT mime, bytes FROM arquivos WHERE id = ? AND owner_id = ?');
  const inserirArquivo = db.prepare('INSERT INTO arquivos (id, owner_id, mime, bytes, largura, altura) VALUES (?, ?, ?, ?, ?, ?)');
  const apagarArquivo = db.prepare('DELETE FROM arquivos WHERE id = ? AND owner_id = ?');
  const ligarImagem = db.prepare('UPDATE produtos SET imagem_arquivo_id = ? WHERE id = ? AND owner_id = ?');
  const transacao = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const inserir = db.prepare(
    'INSERT INTO produtos (owner_id, nome, valor_centavos, dias_validade, modalidade_padrao, dia_fixo_padrao, intervalo_padrao, limite_telas) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const atualizar = db.prepare(
    'UPDATE produtos SET nome = ?, valor_centavos = ?, dias_validade = ?, modalidade_padrao = ?, dia_fixo_padrao = ?, intervalo_padrao = ?, limite_telas = ? WHERE id = ? AND owner_id = ? AND arquivado_em IS NULL'
  );
  const listarCustos = db.prepare('SELECT nome, valor_centavos, descricao FROM produto_custos WHERE produto_id = ? AND owner_id = ? ORDER BY ordem, id');
  const custosDe = (produtoId, dono) => listarCustos.all(produtoId, dono).map((c) => ({ nome: c.nome, valorCentavos: c.valor_centavos, descricao: c.descricao }));
  const inserirCusto = db.prepare('INSERT INTO produto_custos (owner_id, produto_id, nome, valor_centavos, descricao, ordem) VALUES (?, ?, ?, ?, ?, ?)');
  const apagarCustos = db.prepare('DELETE FROM produto_custos WHERE produto_id = ? AND owner_id = ?');
  const gravarCustos = (produtoId, dono, lista) => lista.forEach((c, i) => inserirCusto.run(dono, produtoId, c.nome, c.valorCentavos, c.descricao, i));
  const contarAcima = db.prepare('SELECT COUNT(*) AS n FROM clientes WHERE produto_id = ? AND owner_id = ? AND excluido_em IS NULL AND telas > ?');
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
    const dinheiro = pode(req.usuario.papel, 'financeiro:ler');
    res.json(listar.all(req.usuario.contaId).map((l) => paraApi(l, dinheiro, dinheiro ? custosDe(l.id, req.usuario.contaId) : null)));
  });

  router.post('/', exigirPermissao('produtos:escrever'), (req, res) => {
    const { dados, erro } = validarProduto(req.body);
    if (erro) return res.status(400).json({ erro });
    const id = transacao(() => {
      const info = inserir.run(req.usuario.contaId, dados.nome, dados.valorCentavos, dados.diasValidade, dados.modalidadePadrao, dados.diaFixoPadrao, dados.intervaloPadrao, dados.limiteTelas ?? null);
      const novo = Number(info.lastInsertRowid);
      if (dados.custos?.length) gravarCustos(novo, req.usuario.contaId, dados.custos);
      return novo;
    });
    return res.status(201).json(paraApi(buscar.get(id, req.usuario.contaId), true, custosDe(id, req.usuario.contaId)));
  });

  router.put('/:id', exigirPermissao('produtos:escrever'), (req, res) => {
    const { dados, erro } = validarProduto(req.body);
    if (erro) return res.status(400).json({ erro });
    const atual = buscar.get(req.produtoId, req.usuario.contaId);
    if (!atual) return res.status(404).json({ erro: 'Produto não encontrado.' });
    // limite de telas: quem não manda o campo NÃO muda o limite que já existe
    const limite = dados.limiteTelas === undefined ? atual.limite_telas : dados.limiteTelas;
    const info = transacao(() => {
      const r = atualizar.run(dados.nome, dados.valorCentavos, dados.diasValidade, dados.modalidadePadrao, dados.diaFixoPadrao, dados.intervaloPadrao, limite, req.produtoId, req.usuario.contaId);
      if (r.changes !== 0 && dados.custos !== undefined) { apagarCustos.run(req.produtoId, req.usuario.contaId); gravarCustos(req.produtoId, req.usuario.contaId, dados.custos); } // substitui a lista inteira
      return r;
    });
    if (info.changes === 0) return res.status(404).json({ erro: 'Produto não encontrado.' });
    // baixar o limite NÃO mexe em clientes existentes: só avisa quantos ficaram acima dele
    const acima = limite === null ? 0 : Number(contarAcima.get(req.produtoId, req.usuario.contaId, limite).n);
    return res.json({ ...paraApi(buscar.get(req.produtoId, req.usuario.contaId), true, custosDe(req.produtoId, req.usuario.contaId)), clientesAcimaDoLimite: acima });
  });

  router.delete('/:id', exigirPermissao('produtos:escrever'), (req, res) => {
    const dono = req.usuario.contaId;
    const achou = transacao(() => {
      const atual = imagemDoPlano.get(req.produtoId, dono);
      const info = arquivar.run(req.produtoId, dono);
      if (info.changes === 0) return false;
      if (atual?.arquivo) { ligarImagem.run(null, req.produtoId, dono); apagarArquivo.run(atual.arquivo, dono); }
      return true;
    });
    if (!achou) return res.status(404).json({ erro: 'Produto não encontrado.' });
    return res.status(204).end();
  });

  // ---------- imagem do plano ----------
  // O corpo é o arquivo cru; o tipo enviado pelo cliente é ignorado (vale o que há dentro, reescrito por lib/imagem.js).
  const corpoCru = express.raw({ type: () => true, limit: '600kb' });

  router.put('/:id/imagem', exigirPermissao('produtos:escrever'), corpoCru, (req, res) => {
    const dono = req.usuario.contaId;
    if (!imagemDoPlano.get(req.produtoId, dono)) return res.status(404).json({ erro: 'Produto não encontrado.' });
    let img;
    try { img = sanitizarImagem(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)); } catch (e) {
      return res.status(400).json({ erro: e.publico ? e.message : 'Imagem inválida ou corrompida.' });
    }
    transacao(() => {
      const antiga = imagemDoPlano.get(req.produtoId, dono)?.arquivo;
      const id = crypto.randomBytes(16).toString('hex');
      inserirArquivo.run(id, dono, img.mime, img.bytes, img.largura, img.altura);
      ligarImagem.run(id, req.produtoId, dono);
      if (antiga) apagarArquivo.run(antiga, dono);
    });
    return res.status(204).end();
  });

  router.get('/:id/imagem', exigirPermissao('produtos:ler'), (req, res) => {
    const dono = req.usuario.contaId;
    const id = imagemDoPlano.get(req.produtoId, dono)?.arquivo;
    const arq = id ? lerArquivo.get(id, dono) : null;
    if (!arq) return res.status(404).json({ erro: 'Este plano não tem imagem.' });
    res.set({ 'Content-Type': arq.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline; filename="plano"' });
    return res.send(Buffer.from(arq.bytes));
  });

  router.delete('/:id/imagem', exigirPermissao('produtos:escrever'), (req, res) => {
    const dono = req.usuario.contaId;
    const atual = imagemDoPlano.get(req.produtoId, dono);
    if (!atual) return res.status(404).json({ erro: 'Produto não encontrado.' });
    if (atual.arquivo) transacao(() => { ligarImagem.run(null, req.produtoId, dono); apagarArquivo.run(atual.arquivo, dono); });
    return res.status(204).end();
  });

  return router;
}
