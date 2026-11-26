import { exigirPermissao } from '../permissoes.js';
import { dataValida, calcularVencimento } from '../lib/datas.js';
import { desneutralizar, lerCsv, montarCsv } from '../lib/csv.js';
import { lerContato, protegerContato } from '../lib/protecao-dados.js';
import { espelharCliente } from '../lib/contratacoes.js';
import { traduzirErroAssinatura, vagasRestantes } from '../lib/assinatura.js';

// T25: exportar/importar CSV e excluir em lote. Montado dentro de rotasClientes (usa o mesmo router, db, cripto).
export const LOTE_MAX = 500;
const semAcento = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const COLUNAS = { nome: 'nome', whatsapp: 'contato', contato: 'contato', telefone: 'contato', plano: 'plano', produto: 'plano', vencimento: 'vencimento', notificacoes: 'notificacoes', telas: 'telas', notas: 'notas', observacoes: 'notas' };
const SIM = ['', 'sim', 's', '1', 'true'];
const NAO = ['nao', 'n', '0', 'false'];

function dataDoCsv(t) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : t;
}

export function montarRotasLote(router, { db, cripto, relogio, validarCliente, listar, inserir, excluir, aoMudarClientes }) {
  const produtosAtivos = db.prepare('SELECT id, nome, dias_validade, limite_telas FROM produtos WHERE owner_id = ? AND arquivado_em IS NULL ORDER BY id');
  const nomesProdutos = db.prepare('SELECT id, nome FROM produtos WHERE owner_id = ?');
  const contatoExiste = db.prepare('SELECT 1 FROM clientes WHERE owner_id = ? AND contato_hash = ? AND excluido_em IS NULL LIMIT 1');
  const transacao = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  // Valida linha a linha e (se `gravar`) insere só as válidas, numa transação. Nunca devolve contato na resposta.
  function processar(dono, texto, gravar, usuarioId = null) {
    let linhas;
    try { linhas = lerCsv(texto); } catch (e) { return { erro: e.message }; }
    if (linhas.length < 2) return { erro: 'O arquivo precisa ter o cabeçalho e ao menos um cliente.' };
    const indice = {};
    linhas[0].forEach((titulo, i) => { const k = COLUNAS[semAcento(titulo)]; if (k && !(k in indice)) indice[k] = i; });
    if (!('nome' in indice) || !('plano' in indice)) return { erro: 'O cabeçalho precisa ter as colunas "nome" e "plano".' };
    const dados = linhas.slice(1);
    if (dados.length > LOTE_MAX) return { erro: `Importe no máximo ${LOTE_MAX} clientes por vez.` };

    const planos = new Map();
    for (const p of produtosAtivos.all(dono)) { const k = semAcento(p.nome); if (!planos.has(k)) planos.set(k, p); }
    const vistos = new Set();
    const celula = (l, k) => desneutralizar((l[indice[k]] ?? '').trim());

    const resultado = dados.map((l, n) => {
      const linha = n + 2;
      const nome = celula(l, 'nome');
      const falha = (erro) => ({ linha, ok: false, nome, erro });
      const telasTexto = celula(l, 'telas');
      const { dados: v, erro } = validarCliente({
        nome, contato: celula(l, 'contato') || null, produtoId: 1, // produto de verdade é resolvido pelo nome abaixo
        telas: telasTexto === '' ? null : Number(telasTexto),
        notas: celula(l, 'notas') || null,
      });
      if (erro) return falha(erro);
      const plano = planos.get(semAcento(celula(l, 'plano')));
      if (!plano) return falha('Plano não encontrado.');
      if (v.telas != null && plano.limite_telas != null && v.telas > plano.limite_telas) return falha(`O plano ${plano.nome} permite até ${plano.limite_telas} ${plano.limite_telas === 1 ? 'tela' : 'telas'}.`);
      const bruta = dataDoCsv(celula(l, 'vencimento'));
      if (bruta !== '' && !dataValida(bruta)) return falha('Vencimento inválido (use AAAA-MM-DD ou DD/MM/AAAA).');
      const nt = semAcento(celula(l, 'notificacoes'));
      if (!SIM.includes(nt) && !NAO.includes(nt)) return falha('Notificações deve ser sim ou não.');
      let hash = null;
      let cifrado = null;
      if (v.contato) {
        ({ contato: cifrado, contatoHash: hash } = protegerContato(cripto, v.contato, dono));
        if (vistos.has(hash) || contatoExiste.get(dono, hash)) return falha('Contato já cadastrado.');
        vistos.add(hash);
      }
      return {
        linha, ok: true, nome,
        grava: [dono, v.nome, cifrado, hash, plano.id, bruta || calcularVencimento(plano.dias_validade, relogio()), NAO.includes(nt) ? 0 : 1, v.telas ?? null, v.notas ?? null],
      };
    });

    const validos = resultado.filter((r) => r.ok);
    const vagas = vagasRestantes(db, dono); // null = sem limite
    let importados = 0;
    if (gravar && validos.length) {
      if (vagas !== null && validos.length > vagas) return { limite: { vagas, validos: validos.length } }; // tudo ou nada: nada é importado
      try {
        transacao(() => { for (const r of validos) espelharCliente(db, Number(inserir.run(...r.grava).lastInsertRowid), relogio(), usuarioId); });
      } catch (e) {
        const t = traduzirErroAssinatura(e, db, dono);
        if (t) return { traduzido: t };
        throw e;
      }
      importados = validos.length;
    }
    return {
      vagas,
      total: resultado.length, validos: validos.length, invalidos: resultado.length - validos.length, importados,
      linhas: resultado.map(({ linha, ok, nome, erro }) => ({ linha, ok, nome, ...(erro && { erro }) })),
    };
  }

  router.get('/csv', exigirPermissao('clientes:exportar'), (req, res) => {
    const dono = req.usuario.contaId;
    const nomes = new Map(nomesProdutos.all(dono).map((p) => [p.id, p.nome]));
    const linhas = [['nome', 'whatsapp', 'plano', 'vencimento', 'notificacoes', 'telas', 'notas']];
    for (const l of listar.all(dono)) {
      const { contato } = lerContato(cripto, l);
      linhas.push([l.nome, contato ?? '', nomes.get(l.produto_id) ?? '', l.vencimento ?? '', l.notificacoes === 1 ? 'sim' : 'não', l.telas ?? '', l.notas ?? '']);
    }
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="clientes.csv"' });
    res.send(montarCsv(linhas));
  });

  router.post('/importar', exigirPermissao('clientes:escrever'), (req, res) => {
    const { csv, confirmar } = req.body ?? {};
    if (typeof csv !== 'string') return res.status(400).json({ erro: 'Envie o conteúdo do arquivo CSV.' });
    const r = processar(req.usuario.contaId, csv, confirmar === true, req.usuario.id);
    if (r.erro) return res.status(400).json({ erro: r.erro });
    if (r.traduzido) return res.status(r.traduzido.status).json(r.traduzido.corpo);
    if (r.limite) return res.status(409).json({ erro: `Seu limite permite mais ${r.limite.vagas} cliente(s) e o arquivo tem ${r.limite.validos} linhas válidas. Nada foi importado: reduza o arquivo ou peça para ampliar o limite.`, codigo: 'LIMITE_CLIENTES', vagas: r.limite.vagas, validos: r.limite.validos });
    if (r.importados) aoMudarClientes(req.usuario.contaId);
    return res.json(r);
  });

  router.post('/excluir-lote', exigirPermissao('clientes:excluir'), (req, res) => {
    const { ids } = req.body ?? {};
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > LOTE_MAX || !ids.every((i) => Number.isSafeInteger(i) && i > 0)) {
      return res.status(400).json({ erro: `Selecione de 1 a ${LOTE_MAX} clientes.` });
    }
    const excluidos = transacao(() => ids.reduce((t, id) => t + Number(excluir.run(id, req.usuario.contaId).changes), 0));
    if (excluidos) aoMudarClientes(req.usuario.contaId);
    return res.json({ excluidos });
  });
}
