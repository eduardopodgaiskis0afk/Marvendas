// Relatório financeiro (U9b), lado da tela: só monta o pedido e formata. TODA a regra de contas está no servidor
// (server/services/financeiro.js); aqui nada é recalculado.
import { formatarData } from '../lib/datas.js';

export const PERIODOS = { dia: 'Dia', semana: 'Semana', mes: 'Mês', ano: 'Ano', personalizado: 'Personalizado' };
const DIAS_MAX = 1100;
const MAX_PONTOS_GRAFICO = 14;
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000) + 1;

// → { consulta: 'periodo=mes&...' } ou { erro } em português (a API também valida; isto evita a ida e volta)
export function consultaDoRelatorio({ periodo = 'mes', data, de, ate, produtoId, clienteId }) {
  if (!Object.hasOwn(PERIODOS, periodo)) return { erro: 'Período inválido.' };
  const p = new URLSearchParams({ periodo });
  if (periodo === 'personalizado') {
    if (!dataValida(de) || !dataValida(ate)) return { erro: 'Informe as datas inicial e final do período.' };
    if (de > ate) return { erro: 'A data inicial não pode ser depois da final.' };
    if (diasEntre(de, ate) > DIAS_MAX) return { erro: `O período pode ter no máximo ${DIAS_MAX} dias.` };
    p.set('de', de); p.set('ate', ate);
  } else if (data) p.set('data', data);
  if (produtoId) p.set('produtoId', String(produtoId));
  if (clienteId) p.set('clienteId', String(clienteId));
  return { consulta: p.toString() };
}

export function rotuloDoPeriodo({ tipo, de, ate }) {
  if (tipo === 'dia') return formatarData(de);
  if (tipo === 'mes') return `${MESES[Number(de.slice(5, 7)) - 1]} de ${de.slice(0, 4)}`;
  if (tipo === 'ano') return de.slice(0, 4);
  return `${formatarData(de)} a ${formatarData(ate)}`;
}

export const rotuloDoPonto = (periodo, granularidade) => (granularidade === 'dia' ? `${periodo.slice(8, 10)}/${periodo.slice(5, 7)}` : `${periodo.slice(5, 7)}/${periodo.slice(0, 4)}`);

// Pontos do gráfico de barras (faturamento). Com muitos pontos (ex.: 30 dias) as barras ficariam ilegíveis: devolve null e a tela mostra só a tabela.
export function graficoDaSerie(serie) {
  if (serie.pontos.length > MAX_PONTOS_GRAFICO) return null;
  return serie.pontos.map((p) => ({ rotulo: rotuloDoPonto(p.periodo, serie.granularidade), valor: p.recebidoCentavos, tom: 'primario' }));
}

export const avisoDosFiltros = (filtros) => (filtros.despesasGeraisIncluidas ? null : 'Com filtro de plano ou cliente, as despesas gerais não entram na conta (elas não pertencem a um plano nem a um cliente). O lucro mostrado considera só o faturamento e os custos ligados à seleção.');

export const semMovimento = (r) => r.recebidoCentavos === 0 && r.pendenteCentavos === 0 && r.despesasGeraisCentavos === 0 && r.custosServicoCentavos === 0;
