// Converte o texto digitado ("29,90", "29.9", "30") em centavos INTEIROS, sem passar por float
// (0,1 + 0,2 e afins). Devolve null se o texto não for um valor em reais válido.
export function reaisParaCentavos(texto) {
  const limpo = String(texto).trim().replace(/^R\$\s*/, '');
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(limpo);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
}

export function formatarReais(centavos) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
