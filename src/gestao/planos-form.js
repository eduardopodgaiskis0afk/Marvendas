import { reaisParaCentavos } from '../lib/dinheiro.js';

// Lógica pura (sem React) do formulário de um plano do sistema. O servidor valida tudo de novo; aqui só se monta o corpo.
export const MAX_DESCRICOES = 8;
export const LIMITES = Object.freeze({ nome: 60, descricao: 200, rotuloCobranca: 20, textoBotao: 40, mensagemAdicional: 200, item: 80 });

let seq = 0;
const novoId = () => `d${Date.now().toString(36)}${(seq += 1)}`;
const reais = (c) => (c / 100).toFixed(2).replace('.', ',');

// Plano da API (ou null para um novo) → estado do formulário. Cada descrição vira um item com id próprio (edição independente).
export function formDoPlano(p) {
  if (!p) {
    return { nome: '', descricao: '', preco: '', rotuloCobranca: '/mês', textoBotao: '', mensagemAdicional: '', itens: [], duracaoQtd: '1', duracaoUnidade: 'MESES', limite: '', ordem: '0', ativo: true, vitrine: true };
  }
  return {
    nome: p.nome, descricao: p.descricao ?? '', preco: reais(p.precoCentavos), rotuloCobranca: p.rotuloCobranca ?? '', textoBotao: p.textoBotao ?? '', mensagemAdicional: p.mensagemAdicional ?? '',
    itens: p.funcionalidades.map((texto) => ({ id: novoId(), texto })), duracaoQtd: String(p.duracaoQtd), duracaoUnidade: p.duracaoUnidade,
    limite: p.limiteClientes === null ? '' : String(p.limiteClientes), ordem: String(p.ordem), ativo: p.ativo, vitrine: p.vitrine,
  };
}

// ---- descrições (itens): adicionar, editar, excluir, mover ----
export const adicionarItem = (itens) => (itens.length >= MAX_DESCRICOES ? itens : [...itens, { id: novoId(), texto: '' }]);
export const editarItem = (itens, id, texto) => itens.map((i) => (i.id === id ? { ...i, texto } : i));
export const removerItem = (itens, id) => itens.filter((i) => i.id !== id);
export function moverItem(itens, id, passo) {
  const i = itens.findIndex((x) => x.id === id);
  const j = i + passo;
  if (i < 0 || j < 0 || j >= itens.length) return itens;
  const novo = [...itens];
  [novo[i], novo[j]] = [novo[j], novo[i]];
  return novo;
}

const opcional = (t) => (t.trim() === '' ? null : t.trim());

// Formulário → corpo da API. Devolve { corpo } ou { erro }.
export function corpoDoForm(f) {
  const nome = f.nome.trim();
  if (nome.length < 2) return { erro: 'Informe o nome do plano (pelo menos 2 caracteres).' };
  const preco = reaisParaCentavos(f.preco);
  if (preco === null) return { erro: 'Informe o preço em reais, como 39,99 (0 para grátis).' };
  const vazios = f.itens.filter((i) => i.texto.trim() === '').length;
  if (vazios > 0) return { erro: vazios === 1 ? 'Há uma descrição em branco: preencha ou exclua.' : `Há ${vazios} descrições em branco: preencha ou exclua.` };
  const qtd = Number(f.duracaoQtd);
  if (!Number.isInteger(qtd) || qtd < 1) return { erro: 'Informe a duração do contrato (número inteiro).' };
  const limite = String(f.limite).trim() === '' ? null : Number(f.limite);
  if (limite !== null && (!Number.isInteger(limite) || limite < 0)) return { erro: 'O limite de clientes deve ser um número inteiro (ou vazio para sem limite).' };
  return {
    corpo: {
      nome, descricao: opcional(f.descricao), precoCentavos: preco, rotuloCobranca: opcional(f.rotuloCobranca), textoBotao: opcional(f.textoBotao),
      mensagemAdicional: opcional(f.mensagemAdicional), funcionalidades: f.itens.map((i) => i.texto.trim()),
      duracaoQtd: qtd, duracaoUnidade: f.duracaoUnidade, limiteClientes: limite, ordem: Number(f.ordem) || 0, ativo: f.ativo, vitrine: f.vitrine,
    },
  };
}
