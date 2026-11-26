// Custos do plano (U7), lado da tela: prévia ao vivo do lucro e da margem enquanto se digita. O SERVIDOR calcula de novo e é quem vale;
// esta função tem que dar o mesmo resultado (testado com os mesmos exemplos). Tudo em centavos inteiros.
import { reaisParaCentavos } from '../lib/dinheiro.js';

export const CUSTOS_MAX = 20;

export function calcularLucro(valorCentavos, custos) {
  const custoTotalCentavos = custos.reduce((t, c) => t + c.valorCentavos, 0);
  const lucroEstimadoCentavos = valorCentavos - custoTotalCentavos;
  const margemPercentual = valorCentavos > 0 ? Math.round((lucroEstimadoCentavos / valorCentavos) * 1000) / 10 : null;
  return { custoTotalCentavos, lucroEstimadoCentavos, margemPercentual };
}

// Linhas do formulário ({ nome, valor: '10,00', descricao }) → { custos } para a API, ou { erro } em português. Linha totalmente vazia é ignorada.
export function custosDoFormulario(linhas) {
  const custos = [];
  for (const [i, l] of linhas.entries()) {
    const nome = String(l.nome ?? '').trim();
    const valorTxt = String(l.valor ?? '').trim();
    const descricao = String(l.descricao ?? '').trim();
    if (nome === '' && valorTxt === '' && descricao === '') continue;
    if (nome === '') return { erro: `Informe o nome do custo ${i + 1}.` };
    const valorCentavos = valorTxt === '' ? 0 : reaisParaCentavos(valorTxt);
    if (valorCentavos === null) return { erro: `Informe um valor válido para “${nome}” (como 10,00).` };
    custos.push({ nome, valorCentavos, ...(descricao !== '' && { descricao }) });
  }
  if (custos.length > CUSTOS_MAX) return { erro: `No máximo ${CUSTOS_MAX} custos por plano.` };
  return { custos };
}

// "R$ 10,00" a partir de centavos já vindos da API → texto de campo ("10,00")
export const centavosParaCampo = (c) => (c / 100).toFixed(2).replace('.', ',');

export const margemTexto = (m) => (m === null ? '—' : `${String(m).replace('.', ',')}%`);
