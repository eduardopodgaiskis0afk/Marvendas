import { dataValida, diferencaDias, maiorData, somarDias } from './datas.js';

// Motor de recorrência PURO: só datas de calendário 'YYYY-MM-DD' (sem fuso, sem relógio, sem banco). Quem chama decide
// "que dia é hoje" (no fuso da empresa); aqui só se calcula a sequência de vencimentos de UMA contratação.
//
// Regra de ouro dos meses: a âncora é o DIA PEDIDO (diaFixo), nunca a data anterior. Dia 31 vira 28/29/30 nos meses
// curtos e VOLTA ao 31 no seguinte (31/01 → 28/02 → 31/03), em vez de "derreter" para o dia 28 para sempre.
export const MODALIDADES = Object.freeze(['DATA_FIXA_MENSAL', 'INTERVALO_DIAS', 'INTERVALO_MESES', 'UNICA', 'PERSONALIZADA']);
export const POLITICAS = Object.freeze(['MANTER_CALENDARIO', 'RECOMECAR_NO_PAGAMENTO']);
const DATAS_PERSONALIZADAS_MAX = 60;
const CALENDARIO_MAX = 120;

const partes = (data) => data.split('-').map(Number);
const dois = (n) => String(n).padStart(2, '0');
const exigirData = (d) => { if (!dataValida(d)) throw new Error(`Data inválida: ${d}`); return d; };
const inteiroEntre = (n, a, b) => Number.isInteger(n) && n >= a && n <= b;

export function diasNoMes(ano, mes) {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate(); // dia 0 do mês seguinte = último dia deste mês
}

// Mesma âncora de dia, `meses` meses depois; cai no último dia se o mês não tem aquele dia.
function somarMeses(data, meses, diaAncora) {
  const [a, m] = partes(data);
  const total = a * 12 + (m - 1) + meses;
  const ano = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  return `${ano}-${dois(mes)}-${dois(Math.min(diaAncora, diasNoMes(ano, mes)))}`;
}

// Normaliza e valida; descarta campos que não pertencem à modalidade. Devolve { regra } ou { erro }.
export function validarRegra(entrada) {
  if (entrada === null || typeof entrada !== 'object') return { erro: 'Informe a recorrência.' };
  const { modalidade, diaFixo, intervalo, datas } = entrada;
  if (!MODALIDADES.includes(modalidade)) return { erro: 'Modalidade de recorrência inválida.' };
  switch (modalidade) {
    case 'DATA_FIXA_MENSAL':
      return inteiroEntre(diaFixo, 1, 31) ? { regra: { modalidade, diaFixo } } : { erro: 'O dia fixo deve estar entre 1 e 31.' };
    case 'INTERVALO_DIAS':
      return inteiroEntre(intervalo, 1, 3650) ? { regra: { modalidade, intervalo } } : { erro: 'O intervalo deve ser de 1 a 3650 dias.' };
    case 'INTERVALO_MESES':
      if (!inteiroEntre(intervalo, 1, 24)) return { erro: 'O intervalo deve ser de 1 a 24 meses.' };
      return inteiroEntre(diaFixo, 1, 31) ? { regra: { modalidade, intervalo, diaFixo } } : { erro: 'O dia de referência deve estar entre 1 e 31.' };
    case 'UNICA':
      return { regra: { modalidade } };
    default: { // PERSONALIZADA
      if (!Array.isArray(datas) || datas.length < 1 || datas.length > DATAS_PERSONALIZADAS_MAX) return { erro: `Informe de 1 a ${DATAS_PERSONALIZADAS_MAX} datas.` };
      if (!datas.every(dataValida)) return { erro: 'Há uma data inválida na lista.' };
      if (!datas.every((d, i) => i === 0 || d > datas[i - 1])) return { erro: 'As datas devem estar em ordem crescente e sem repetição.' };
      return { regra: { modalidade, datas: [...datas] } };
    }
  }
}

// Regra pronta a partir do primeiro vencimento: o dia fixo é o dia dele (Cláudia: 10/12 → todo dia 10).
export function regraPadrao(modalidade, primeiroVencimento, intervalo) {
  const dia = partes(exigirData(primeiroVencimento))[2];
  const { regra, erro } = validarRegra({ modalidade, diaFixo: dia, intervalo });
  if (erro) throw new Error(erro);
  return regra;
}

// Próxima data DEPOIS de `atual` (estritamente maior). null = acabou (pagamento único ou lista personalizada esgotada).
export function proximoVencimento(regra, atual) {
  const { regra: r, erro } = validarRegra(regra);
  if (erro) throw new Error(erro);
  exigirData(atual);
  switch (r.modalidade) {
    case 'DATA_FIXA_MENSAL': return somarMeses(atual, 1, r.diaFixo);
    case 'INTERVALO_DIAS': return somarDias(atual, r.intervalo);
    case 'INTERVALO_MESES': return somarMeses(atual, r.intervalo, r.diaFixo);
    case 'UNICA': return null;
    default: return r.datas.find((d) => d > atual) ?? null;
  }
}

// Os próximos `quantidade` vencimentos, começando no primeiro (que é o que foi informado, mesmo fora do dia fixo).
export function gerarCalendario(regra, primeiroVencimento, quantidade) {
  if (!inteiroEntre(quantidade, 1, CALENDARIO_MAX)) throw new Error(`Quantidade inválida (1 a ${CALENDARIO_MAX}).`);
  exigirData(primeiroVencimento);
  const lista = [primeiroVencimento];
  while (lista.length < quantidade) {
    const prox = proximoVencimento(regra, lista[lista.length - 1]);
    if (prox === null) break;
    lista.push(prox);
  }
  return lista;
}

// Primeiro período "proporcional": valor × (dias do início ao 1º vencimento) ÷ (dias de um ciclo cheio). Centavos inteiros,
// nunca negativo e nunca acima do valor cheio.
export function valorProporcional({ valorCentavos, inicio, primeiroVencimento, regra }) {
  exigirData(inicio);
  exigirData(primeiroVencimento);
  if (!Number.isSafeInteger(valorCentavos) || valorCentavos < 0) throw new Error('Valor inválido.');
  const dias = diferencaDias(inicio, primeiroVencimento);
  if (dias < 0) throw new Error('A data de início não pode ser depois do primeiro vencimento.');
  const seguinte = proximoVencimento(regra, primeiroVencimento);
  if (seguinte === null) throw new Error('Sem ciclo para calcular a proporção (pagamento único ou lista esgotada).');
  const ciclo = diferencaDias(primeiroVencimento, seguinte);
  return Math.min(valorCentavos, Math.round((valorCentavos * dias) / ciclo));
}

// Depois de pagar. Dia fixo / meses: o calendário não anda (pagar atrasado não desloca o dia). Intervalo de dias: quem
// paga atrasado recomeça a contar do dia do pagamento; quem paga adiantado continua de onde parou (não perde dias).
export const politicaPadrao = (modalidade) => (modalidade === 'INTERVALO_DIAS' ? 'RECOMECAR_NO_PAGAMENTO' : 'MANTER_CALENDARIO');

export function proximoAposPagamento(regra, { vencimento, pagoEm, politica }) {
  const { regra: r, erro } = validarRegra(regra);
  if (erro) throw new Error(erro);
  exigirData(vencimento);
  exigirData(pagoEm);
  const p = politica ?? politicaPadrao(r.modalidade);
  if (!POLITICAS.includes(p)) throw new Error('Política de atraso inválida.');
  return proximoVencimento(r, p === 'RECOMECAR_NO_PAGAMENTO' ? maiorData(vencimento, pagoEm) : vencimento);
}
