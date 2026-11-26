import { dataValida, diferencaDias, hoje as hojeSP, somarDias } from '../lib/datas.js';

// ÚNICO lugar da regra financeira do relatório (a tela só formata). Tudo em centavos inteiros, dia de São Paulo.
//   faturamento (recebido)  cobranças PAGAS cujo pagamento caiu no período
//   pendente                cobranças PENDENTES que vencem no período
//   despesas gerais         despesas SEM vínculo com cliente/serviço
//   custos de serviço       custo do plano CONGELADO nas cobranças pagas + despesas COM vínculo
//   lucro estimado          faturamento − despesas gerais − custos de serviço
// Custo do plano nunca é lido de `despesas`: entra só pelo snapshot da cobrança (sem dupla contagem).
// Filtrar por plano ou por cliente tira as despesas gerais (não pertencem a plano nem a cliente) e deixa só o que é rastreável.
export const PERIODOS = ['dia', 'semana', 'mes', 'ano', 'personalizado'];
export const DIAS_MAX_PERSONALIZADO = 1100;
const DIAS_SERIE_POR_DIA = 62;

const diaSP = (instante) => hojeSP(new Date(instante));
const soma = (lista, campo) => lista.reduce((t, x) => t + x[campo], 0);

function fimDoMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return somarDias(m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`, -1);
}

// Intervalo [de, ate] do período pedido. Semana = segunda a domingo. Devolve { erro } se o pedido for inválido.
export function intervaloDoPeriodo({ periodo = 'mes', data, de, ate }, agora = new Date()) {
  if (!PERIODOS.includes(periodo)) return { erro: `Período inválido. Use: ${PERIODOS.join(', ')}.` };
  if (periodo === 'personalizado') {
    if (!dataValida(de) || !dataValida(ate)) return { erro: 'Informe as datas inicial e final do período.' };
    if (de > ate) return { erro: 'A data inicial não pode ser depois da final.' };
    if (diferencaDias(de, ate) + 1 > DIAS_MAX_PERSONALIZADO) return { erro: `O período pode ter no máximo ${DIAS_MAX_PERSONALIZADO} dias.` };
    return { tipo: periodo, de, ate };
  }
  if (data !== undefined && !dataValida(data)) return { erro: 'Data inválida.' };
  const ref = data ?? hojeSP(agora);
  if (periodo === 'dia') return { tipo: periodo, de: ref, ate: ref };
  if (periodo === 'semana') {
    const [a, m, d] = ref.split('-').map(Number);
    const segunda = somarDias(ref, -((new Date(Date.UTC(a, m - 1, d)).getUTCDay() + 6) % 7));
    return { tipo: periodo, de: segunda, ate: somarDias(segunda, 6) };
  }
  if (periodo === 'mes') return { tipo: periodo, de: `${ref.slice(0, 7)}-01`, ate: fimDoMes(ref.slice(0, 7)) };
  return { tipo: periodo, de: `${ref.slice(0, 4)}-01-01`, ate: `${ref.slice(0, 4)}-12-31` };
}

// Lista de chaves da série: por dia (período curto) ou por mês.
function chavesDaSerie(de, ate) {
  const porDia = diferencaDias(de, ate) + 1 <= DIAS_SERIE_POR_DIA;
  const chaves = [];
  if (porDia) for (let d = de; d <= ate; d = somarDias(d, 1)) chaves.push(d);
  else {
    let [a, m] = de.slice(0, 7).split('-').map(Number);
    const ultimo = ate.slice(0, 7);
    for (;;) {
      const k = `${a}-${String(m).padStart(2, '0')}`;
      chaves.push(k);
      if (k >= ultimo) break;
      m += 1;
      if (m > 12) { m = 1; a += 1; }
    }
  }
  return { granularidade: porDia ? 'dia' : 'mes', chaves, chave: (dia) => (porDia ? dia : dia.slice(0, 7)) };
}

export function calcularRelatorio(db, { contaId, intervalo, produtoId = null, clienteId = null }) {
  const { de, ate } = intervalo;
  const filtrado = produtoId !== null || clienteId !== null;
  // janela com folga de 1 dia por causa do UTC; o dia exato é conferido em São Paulo
  const janelaDe = somarDias(de, -1);
  const janelaAte = somarDias(ate, 2);

  const filtroCob = `${produtoId !== null ? ' AND b.produto_id = ?' : ''}${clienteId !== null ? ' AND b.cliente_id = ?' : ''}`;
  const argsCob = [...(produtoId !== null ? [produtoId] : []), ...(clienteId !== null ? [clienteId] : [])];

  const pagas = db.prepare(
    `SELECT b.valor_centavos AS valor, b.custo_centavos AS custo, b.pago_em,
            COALESCE(k.nome_servico, p.nome, 'Sem serviço') AS servico
       FROM cobrancas b LEFT JOIN contratacoes k ON k.id = b.contratacao_id LEFT JOIN produtos p ON p.id = b.produto_id
      WHERE b.owner_id = ? AND b.estado = 'PAGA' AND b.pago_em >= ? AND b.pago_em < ?${filtroCob}`
  ).all(contaId, janelaDe, janelaAte, ...argsCob).map((p) => ({ ...p, dia: diaSP(p.pago_em) })).filter((p) => p.dia >= de && p.dia <= ate);

  const pendentes = db.prepare(
    `SELECT b.valor_centavos AS valor FROM cobrancas b
      WHERE b.owner_id = ? AND b.estado = 'PENDENTE' AND b.vencimento_ref >= ? AND b.vencimento_ref <= ?${filtroCob}`
  ).all(contaId, de, ate, ...argsCob);

  // despesas: a ligação com o plano vem do serviço vinculado; com filtro, só entram as vinculadas que casam
  const filtroDesp = `${produtoId !== null ? ' AND k.produto_id = ?' : ''}${clienteId !== null ? ' AND d.cliente_id = ?' : ''}`;
  const despesas = db.prepare(
    `SELECT d.valor_centavos AS valor, d.data, (d.cliente_id IS NOT NULL OR d.contratacao_id IS NOT NULL) AS vinculada
       FROM despesas d LEFT JOIN contratacoes k ON k.id = d.contratacao_id
      WHERE d.owner_id = ? AND d.excluida_em IS NULL AND d.data >= ? AND d.data <= ?${filtroDesp}${filtrado ? ' AND (d.cliente_id IS NOT NULL OR d.contratacao_id IS NOT NULL)' : ''}`
  ).all(contaId, de, ate, ...(produtoId !== null ? [produtoId] : []), ...(clienteId !== null ? [clienteId] : []));

  const gerais = despesas.filter((d) => !d.vinculada);
  const vinculadas = despesas.filter((d) => d.vinculada);
  const recebido = soma(pagas, 'valor');
  const custosPlano = soma(pagas, 'custo');
  const despesasGerais = soma(gerais, 'valor');
  const despesasVinculadas = soma(vinculadas, 'valor');
  const custosServico = custosPlano + despesasVinculadas;
  const lucro = recebido - despesasGerais - custosServico;

  const grupos = new Map();
  for (const p of pagas) {
    const g = grupos.get(p.servico) ?? { servico: p.servico, recebidoCentavos: 0, pagamentos: 0, custoPlanoCentavos: 0 };
    g.recebidoCentavos += p.valor; g.pagamentos += 1; g.custoPlanoCentavos += p.custo;
    grupos.set(p.servico, g);
  }
  const porServico = [...grupos.values()].sort((a, b) => b.recebidoCentavos - a.recebidoCentavos || a.servico.localeCompare(b.servico, 'pt-BR'));

  const { granularidade, chaves, chave } = chavesDaSerie(de, ate);
  const serie = new Map(chaves.map((k) => [k, { periodo: k, recebidoCentavos: 0, despesasCentavos: 0, custoPlanoCentavos: 0 }]));
  for (const p of pagas) { const s = serie.get(chave(p.dia)); s.recebidoCentavos += p.valor; s.custoPlanoCentavos += p.custo; }
  for (const d of despesas) serie.get(chave(d.data)).despesasCentavos += d.valor;
  const pontos = [...serie.values()].map((s) => ({ ...s, lucroCentavos: s.recebidoCentavos - s.despesasCentavos - s.custoPlanoCentavos }));

  return {
    periodo: { tipo: intervalo.tipo, de, ate },
    filtros: { produtoId, clienteId, despesasGeraisIncluidas: !filtrado },
    recebidoCentavos: recebido,
    pendenteCentavos: soma(pendentes, 'valor'),
    despesasGeraisCentavos: despesasGerais,
    custosServicoCentavos: custosServico,
    custosPlanoCentavos: custosPlano,
    despesasVinculadasCentavos: despesasVinculadas,
    despesasTotalCentavos: despesasGerais + despesasVinculadas,
    lucroEstimadoCentavos: lucro,
    margemPercentual: recebido > 0 ? Math.round((lucro * 1000) / recebido) / 10 : null,
    porServico,
    serie: { granularidade, pontos },
  };
}
