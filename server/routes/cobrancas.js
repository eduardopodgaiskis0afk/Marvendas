import express from 'express';
import { exigirPermissao } from '../permissoes.js';
import { linkDaCobranca } from '../lib/pagamento-empresa.js';
import { criarEdicaoContratacoes } from '../services/contratacao-edicao.js';

// Lista de cobranças da empresa, por serviço e ciclo (T29b). Só para quem vê financeiro (há valores). Somente leitura:
// cobrança PAGA nunca muda e as demais mudam pelos fluxos próprios (editar/suspender/pagar o serviço). O contato do cliente
// nunca sai daqui (só o nome). "Substituída" é cobrança cancelada porque nasceu outra no lugar: aparece como histórico.
const ESTADOS = ['PENDENTE', 'PAGA', 'EXPIRADA', 'CANCELADA', 'REVISAO_MANUAL'];
const FILTROS = [...ESTADOS, 'SUBSTITUIDA'];
const ID = /^\d{1,15}$/;
const LIMITE_PADRAO = 50;
const LIMITE_MAX = 100;
const BUSCA_MAX = 80;
const escapar = (t) => t.replace(/[\\%_]/g, (c) => `\\${c}`);
const paraIso = (s) => (s ? (s.includes('T') ? s : `${s.replace(' ', 'T')}Z`) : null);

export function rotasCobrancas(db, sessoes, { cripto, appUrl = 'http://localhost:5173', relogio = () => new Date() } = {}) {
  const router = express.Router();
  router.use(sessoes.exigirLogin);

  const resumoSql = db.prepare('SELECT estado, COUNT(*) AS n, COALESCE(SUM(valor_centavos), 0) AS soma FROM cobrancas WHERE owner_id = ? GROUP BY estado');

  router.get('/', exigirPermissao('financeiro:ler'), (req, res) => {
    const dono = req.usuario.contaId;
    const { estado, clienteId, contratacaoId, q, limite = String(LIMITE_PADRAO), pagina = '1' } = req.query;
    const texto = (v) => typeof v === 'string';
    if (estado !== undefined && !(texto(estado) && FILTROS.includes(estado))) return res.status(400).json({ erro: 'Situação inválida.' });
    if (clienteId !== undefined && !(texto(clienteId) && ID.test(clienteId))) return res.status(400).json({ erro: 'Cliente inválido.' });
    if (contratacaoId !== undefined && !(texto(contratacaoId) && ID.test(contratacaoId))) return res.status(400).json({ erro: 'Serviço inválido.' });
    if (q !== undefined && !(texto(q) && q.length <= BUSCA_MAX)) return res.status(400).json({ erro: `A busca pode ter até ${BUSCA_MAX} caracteres.` });
    if (!(texto(limite) && /^\d{1,3}$/.test(limite) && Number(limite) >= 1 && Number(limite) <= LIMITE_MAX)) return res.status(400).json({ erro: `O limite deve ser de 1 a ${LIMITE_MAX}.` });
    if (!(texto(pagina) && /^\d{1,6}$/.test(pagina) && Number(pagina) >= 1)) return res.status(400).json({ erro: 'Página inválida.' });

    const onde = ['b.owner_id = ?'];
    const args = [dono];
    if (estado === 'SUBSTITUIDA') onde.push("b.estado = 'CANCELADA' AND b.cancelada_motivo = 'SUBSTITUIDA'");
    else if (estado !== undefined) { onde.push('b.estado = ?'); args.push(estado); }
    if (clienteId !== undefined) { onde.push('b.cliente_id = ?'); args.push(Number(clienteId)); }
    if (contratacaoId !== undefined) { onde.push('b.contratacao_id = ?'); args.push(Number(contratacaoId)); }
    if (q !== undefined && q.trim() !== '') {
      const padrao = `%${escapar(q.trim())}%`;
      onde.push("(c.nome LIKE ? ESCAPE '\\' OR COALESCE(k.nome_servico, p.nome) LIKE ? ESCAPE '\\')");
      args.push(padrao, padrao);
    }
    const juncoes = `FROM cobrancas b JOIN clientes c ON c.id = b.cliente_id AND c.owner_id = b.owner_id
                      LEFT JOIN contratacoes k ON k.id = b.contratacao_id AND k.owner_id = b.owner_id
                      LEFT JOIN produtos p ON p.id = b.produto_id AND p.owner_id = b.owner_id
                     WHERE ${onde.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) AS n ${juncoes}`).get(...args).n;
    const linhas = db.prepare(
      `SELECT b.id, b.cliente_id, c.nome AS cliente_nome, b.contratacao_id, COALESCE(k.nome_servico, p.nome) AS servico, b.valor_centavos, b.vencimento_ref,
              b.estado, b.ciclo, b.periodo_inicio, b.periodo_fim, b.cancelada_motivo, b.substituida_por, b.pago_em, b.criado_em
         ${juncoes} ORDER BY b.vencimento_ref DESC, b.id DESC LIMIT ? OFFSET ?`
    ).all(...args, Number(limite), (Number(pagina) - 1) * Number(limite));

    const resumo = Object.fromEntries(ESTADOS.map((e) => [e, { quantidade: 0, valorCentavos: 0 }]));
    for (const l of resumoSql.all(dono)) resumo[l.estado] = { quantidade: l.n, valorCentavos: l.soma };

    return res.json({
      itens: linhas.map((l) => ({
        id: l.id, clienteId: l.cliente_id, clienteNome: l.cliente_nome, contratacaoId: l.contratacao_id, servico: l.servico, valorCentavos: l.valor_centavos,
        vencimento: l.vencimento_ref, estado: l.estado, ciclo: l.ciclo, periodoInicio: l.periodo_inicio, periodoFim: l.periodo_fim,
        canceladaMotivo: l.cancelada_motivo, substituidaPor: l.substituida_por, pagoEm: paraIso(l.pago_em), criadaEm: paraIso(l.criado_em),
      })),
      total,
      resumo,
    });
  });

  // O5: link da página de pagamento desta cobrança (para copiar e mandar por outro canal). Só PENDENTE; sempre o MESMO link.
  const daConta = db.prepare('SELECT * FROM cobrancas WHERE id = ? AND owner_id = ?');
  router.post('/:id/link', exigirPermissao('financeiro:ler'), (req, res) => {
    if (!ID.test(req.params.id) || !cripto) return res.status(404).json({ erro: 'Cobrança não encontrada.' });
    const b = daConta.get(Number(req.params.id), req.usuario.contaId);
    if (!b) return res.status(404).json({ erro: 'Cobrança não encontrada.' });
    if (b.estado !== 'PENDENTE') return res.status(409).json({ erro: 'Só cobranças pendentes têm link de pagamento.' });
    return res.json({ link: linkDaCobranca(db, cripto, { dono: b.owner_id, cobrancaId: b.id, base: appUrl }) });
  });

  // O5 (modo manual): o admin marca a cobrança como PAGA = registrar o pagamento do serviço (renova pela regra dele). Só a cobrança
  // do vencimento ATUAL do serviço; as outras se resolvem pela ficha do serviço.
  const edicao = criarEdicaoContratacoes(db);
  router.post('/:id/pagar', exigirPermissao('clientes:renovar'), (req, res) => {
    if (!ID.test(req.params.id)) return res.status(404).json({ erro: 'Cobrança não encontrada.' });
    const b = daConta.get(Number(req.params.id), req.usuario.contaId);
    if (!b) return res.status(404).json({ erro: 'Cobrança não encontrada.' });
    if (b.estado !== 'PENDENTE') return res.status(409).json({ erro: b.estado === 'PAGA' ? 'Esta cobrança já está paga.' : 'Só cobranças pendentes podem ser marcadas como pagas.' });
    const k = b.contratacao_id ? db.prepare('SELECT id, versao, proximo_vencimento FROM contratacoes WHERE id = ? AND owner_id = ?').get(b.contratacao_id, b.owner_id) : null;
    if (!k || k.proximo_vencimento !== b.vencimento_ref) return res.status(409).json({ erro: 'Esta cobrança não é a do vencimento atual do serviço. Registre o pagamento pela ficha do serviço.' });
    const r = edicao.registrarPagamento(b.owner_id, k.id, { versao: k.versao }, req.usuario.id, relogio());
    if (r?.erro) return res.status(r.status ?? 409).json({ erro: r.erro });
    return res.json({ ok: true, cobrancaId: r.cobranca?.id ?? b.id });
  });

  return router;
}
