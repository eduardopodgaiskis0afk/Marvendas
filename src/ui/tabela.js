// Lógica pura da tabela de dados (sem React): busca, ordenação, paginação e seleção. Testada em logica.test.js.

export const normalizar = (valor) => String(valor ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Todos os termos digitados precisam aparecer (sem acento, sem caixa) no texto que `extrator` monta para a linha.
export function filtrar(linhas, termo, extrator) {
  const partes = normalizar(termo).split(/\s+/).filter(Boolean);
  if (partes.length === 0) return linhas;
  return linhas.filter((linha) => {
    const texto = normalizar(extrator(linha));
    return partes.every((p) => texto.includes(p));
  });
}

const vazio = (v) => v === null || v === undefined || v === '';

// Ordena sem alterar a entrada. Número como número, texto sem acento/caixa; vazios SEMPRE no fim (asc ou desc); estável.
export function ordenar(linhas, valorDe, direcao = 'asc') {
  if (typeof valorDe !== 'function') return linhas;
  const sinal = direcao === 'desc' ? -1 : 1;
  const comparar = (a, b) => {
    const va = valorDe(a);
    const vb = valorDe(b);
    if (vazio(va) && vazio(vb)) return 0;
    if (vazio(va)) return 1;
    if (vazio(vb)) return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sinal;
    const na = normalizar(va);
    const nb = normalizar(vb);
    return (na < nb ? -1 : na > nb ? 1 : 0) * sinal;
  };
  return [...linhas].sort(comparar);
}

export function paginar(linhas, pagina, porPagina) {
  const tamanho = Number.isInteger(porPagina) && porPagina > 0 ? porPagina : 10;
  const total = linhas.length;
  const paginas = Math.max(1, Math.ceil(total / tamanho));
  const p = Number.isInteger(pagina) ? Math.min(Math.max(pagina, 1), paginas) : 1;
  const inicio = (p - 1) * tamanho;
  return { itens: linhas.slice(inicio, inicio + tamanho), total, paginas, pagina: p, de: total ? inicio + 1 : 0, ate: total ? Math.min(total, inicio + tamanho) : 0 };
}

// Um id: alterna. Lista + marcar: marca ou desmarca todos.
export function alternarSelecao(selecionados, alvo, marcar) {
  const novo = new Set(selecionados);
  if (Array.isArray(alvo)) {
    for (const id of alvo) { if (marcar) novo.add(id); else novo.delete(id); }
  } else if (novo.has(alvo)) novo.delete(alvo);
  else novo.add(alvo);
  return novo;
}
