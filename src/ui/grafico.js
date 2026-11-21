// Escala dos gráficos de barras (sem React). Nunca devolve NaN nem Infinity: lista vazia, zeros e valores
// inválidos viram uma escala simples 0–1 (era o que a tela de referência mostrava errado: "Infinity").

// Menor "número redondo" (1, 2, 5, 10 × 10^n) que cobre `x`.
export function passoBonito(x) {
  if (!Number.isFinite(x) || x <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(x));
  const f = x / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp;
}

// { passo, min, max, ticks } cobrindo todos os valores (inclusive negativos), com ~`divisoes` linhas de grade.
export function escalaBarras(valores, divisoes = 4) {
  const v = valores.filter((n) => Number.isFinite(n));
  const maxPos = Math.max(0, ...v);
  const maxNeg = Math.max(0, ...v.map((n) => -n));
  const passo = passoBonito(Math.max(maxPos, maxNeg) / divisoes);
  const acima = Math.max(1, Math.ceil(maxPos / passo));
  const abaixo = Math.ceil(maxNeg / passo);
  const ticks = [];
  for (let i = -abaixo; i <= acima; i += 1) ticks.push(i * passo + 0); // "+ 0" troca -0 por 0
  return { passo, min: -abaixo * passo + 0, max: acima * passo, ticks };
}

// Posição vertical (0 = topo, `altura` = base) de um valor na escala. Valor inválido cai no zero.
export function posicaoY(valor, escala, altura) {
  const n = Number.isFinite(valor) ? valor : 0;
  return ((escala.max - n) / (escala.max - escala.min)) * altura;
}
