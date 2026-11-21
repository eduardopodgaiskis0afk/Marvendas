// Datas de vencimento são "datas de calendário" (YYYY-MM-DD) no fuso do negócio, decididas no
// servidor. Nunca dependem do relógio/fuso do navegador do usuário.
// 'YYYY-MM-DD' que existe de verdade no calendário (2026-02-30 não passa)
export function dataValida(texto) {
  if (typeof texto !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const [a, m, d] = texto.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).toISOString().slice(0, 10) === texto;
}

export const FUSO_NEGOCIO = 'America/Sao_Paulo';

const REGEX_DATA = /^\d{4}-\d{2}-\d{2}$/;

// Data de "hoje" em São Paulo. `agora` é injetável para testar a virada do dia.
export function hoje(agora = new Date()) {
  // en-CA formata como YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: FUSO_NEGOCIO, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(agora);
}

// Soma dias de calendário a uma data YYYY-MM-DD (usa UTC só como aritmética: sem horário de verão).
export function somarDias(data, dias) {
  if (!REGEX_DATA.test(data)) throw new Error(`Data inválida: ${data}`);
  const [a, m, d] = data.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d + dias));
  return t.toISOString().slice(0, 10);
}

// Vencimento de quem começa hoje num produto com `diasValidade` (null = produto sem validade).
export function calcularVencimento(diasValidade, agora = new Date()) {
  if (diasValidade === null || diasValidade === undefined) return null;
  return somarDias(hoje(agora), diasValidade);
}

// Dias de calendário de `de` até `ate` (negativo se `ate` é anterior). Usa UTC só como aritmética.
export function diferencaDias(de, ate) {
  if (!REGEX_DATA.test(de) || !REGEX_DATA.test(ate)) throw new Error(`Data inválida: ${de} / ${ate}`);
  const [a1, m1, d1] = de.split('-').map(Number);
  const [a2, m2, d2] = ate.split('-').map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86400000);
}

// YYYY-MM-DD compara certo como texto
export const maiorData = (a, b) => (a >= b ? a : b);

// Base da renovação: quem renova ANTES de vencer continua de onde parou (não perde dias);
// quem já venceu recomeça de hoje (não ganha dias retroativos).
export function novoVencimento(vencimentoAtual, diasValidade, agora = new Date()) {
  return somarDias(maiorData(vencimentoAtual, hoje(agora)), diasValidade);
}
