// Custos do plano (U7). Tudo em centavos inteiros; a tela só formata. Margem em pontos percentuais com 1 casa (null sem venda).
export const CUSTOS_MAX = 20;
const VALOR_MAX = 99_999_999;
const semControle = (t) => ![...t].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

export function calcularLucro(valorCentavos, custos) {
  const custoTotalCentavos = (Array.isArray(custos) ? custos : []).reduce((t, c) => t + c.valorCentavos, 0);
  const lucroEstimadoCentavos = valorCentavos - custoTotalCentavos;
  const margemPercentual = valorCentavos > 0 ? Math.round((lucroEstimadoCentavos / valorCentavos) * 1000) / 10 : null;
  return { custoTotalCentavos, lucroEstimadoCentavos, margemPercentual };
}

// Valida a lista enviada pelo cliente. undefined = não mexe; null/[] = sem custos. Devolve { custos } ou { erro }.
export function validarCustos(entrada) {
  if (entrada === undefined) return { custos: undefined };
  if (entrada === null) return { custos: [] };
  if (!Array.isArray(entrada)) return { erro: 'Os custos devem ser uma lista.' };
  if (entrada.length > CUSTOS_MAX) return { erro: `Informe no máximo ${CUSTOS_MAX} custos por plano.` };
  const custos = [];
  for (const c of entrada) {
    if (c === null || typeof c !== 'object' || Array.isArray(c)) return { erro: 'Cada item de custos precisa de nome e valor.' };
    const estranho = Object.keys(c).find((k) => !['nome', 'valorCentavos', 'descricao'].includes(k));
    if (estranho) return { erro: `Campo do custo não aceito: ${estranho}.` };
    if (typeof c.nome !== 'string' || c.nome.trim().length < 1 || c.nome.trim().length > 80 || !semControle(c.nome)) return { erro: 'O nome do custo deve ter de 1 a 80 caracteres.' };
    if (!Number.isSafeInteger(c.valorCentavos) || c.valorCentavos < 0 || c.valorCentavos > VALOR_MAX) return { erro: 'O valor do custo deve ser um número de 0 a 999.999,99.' };
    if (c.descricao !== undefined && c.descricao !== null && (typeof c.descricao !== 'string' || c.descricao.trim().length > 200 || !semControle(c.descricao))) return { erro: 'A descrição do custo pode ter até 200 caracteres.' };
    custos.push({ nome: c.nome.trim(), valorCentavos: c.valorCentavos, descricao: typeof c.descricao === 'string' && c.descricao.trim() !== '' ? c.descricao.trim() : null });
  }
  return { custos };
}
