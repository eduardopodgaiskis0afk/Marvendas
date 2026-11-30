import { formularioInicial, montarCorpo } from './servicos.js';

// Lógica pura (sem React) da lista de clientes com VÁRIOS serviços: contagem, situação geral, vínculo de um novo serviço a um
// cliente que já existe, seleção para cobrança agrupada e textos de confirmação. O servidor decide os números reais; aqui só se organiza.

// "2 serviços" / "1 serviço" / "Sem serviço" (n vem do servidor: serviços vivos de verdade, nunca um número inventado).
export function rotuloQuantidade(n) {
  if (!Number.isInteger(n) || n <= 0) return 'Sem serviço';
  return `${n} ${n === 1 ? 'serviço' : 'serviços'}`;
}

// Situação geral do cliente: a MESMA regra do servidor (situacaoDoCliente): o serviço que vence primeiro decide.
export function statusGeral({ servicosAtivos, diasEfetivos }) {
  if (!servicosAtivos) return 'SEM_SERVICO';
  if (diasEfetivos === null || diasEfetivos === undefined) return 'ATIVO';
  if (diasEfetivos < 0) return 'INADIMPLENTE';
  if (diasEfetivos === 0) return 'EXPIRA_HOJE';
  return 'ATIVO';
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export function somarDiasIso(data, dias) {
  const m = ISO.exec(data);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + dias));
  return d.toISOString().slice(0, 10);
}

// Corpo do POST /api/clientes/:id/contratacoes para "vincular este plano ao cliente que já existe": o plano preenche os padrões,
// como no cadastro simples (vencimento informado, ou hoje + validade do plano). Devolve { corpo } ou { erro }.
export function corpoDeVinculo(plano, hojeData, vencimentoInformado) {
  if (!plano) return { erro: 'Selecione um plano.' };
  const f = formularioInicial(hojeData, plano);
  const informado = typeof vencimentoInformado === 'string' && ISO.test(vencimentoInformado) ? vencimentoInformado : null;
  f.primeiroVencimento = informado ?? (Number.isInteger(plano.diasValidade) ? somarDiasIso(hojeData, plano.diasValidade) : hojeData);
  f.inicio = hojeData <= f.primeiroVencimento ? hojeData : f.primeiroVencimento;
  return montarCorpo(f);
}

// ---- seleção para cobrança agrupada ----
// `servicos` = resposta de GET /api/clientes/:id/cobranca-agrupada/servicos (cada um com elegivel e motivo).
export const idsElegiveis = (servicos) => (Array.isArray(servicos) ? servicos.filter((s) => s.elegivel).map((s) => s.contratacaoId) : []);

export function alternar(selecionados, id) {
  return selecionados.includes(id) ? selecionados.filter((x) => x !== id) : [...selecionados, id];
}

// "Todos os elegíveis": marca todos; se já estão todos marcados, limpa.
export function alternarTodos(selecionados, servicos) {
  const todos = idsElegiveis(servicos);
  return todos.length > 0 && todos.every((id) => selecionados.includes(id)) ? [] : todos;
}

// Identificador da operação (idempotência do pedido): um por abertura do modal; o mesmo pedido repetido devolve o mesmo grupo.
export function novaOperacao() {
  if (globalThis.crypto?.randomUUID) return `op-${globalThis.crypto.randomUUID()}`;
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Estado do grupo (vem do servidor, nascido das cobranças dos itens) → rótulo e tom do selo.
const ESTADOS_GRUPO = { PENDENTE: ['Pendente', 'alerta'], PARCIAL: ['Parcialmente paga', 'primario'], PAGA: ['Paga', 'sucesso'], CANCELADA: ['Cancelada', 'neutro'] };
export const rotuloEstadoGrupo = (e) => { const [texto, tom] = ESTADOS_GRUPO[e] ?? [e, 'neutro']; return { texto, tom }; };

// ---- renovação ----
// Aviso mostrado na confirmação quando o serviço ainda não venceu (diasRestantes vem do servidor, dia de São Paulo).
export function avisoRenovacao(k) {
  if (!k || !Number.isInteger(k.diasRestantes)) return null;
  const d = k.diasRestantes;
  if (d > 0) return `Renovação antecipada: este serviço só vence em ${d} ${d === 1 ? 'dia' : 'dias'}. O próximo vencimento será calculado a partir do vencimento atual, sem perder dias, e não será criada nova cobrança para o ciclo que já ficar pago.`;
  if (d === 0) return 'Este serviço vence hoje.';
  return `Este serviço está vencido há ${Math.abs(d)} ${Math.abs(d) === 1 ? 'dia' : 'dias'}.`;
}

// Onde a renovação de um serviço é feita: serviço manual tem a própria baixa (compare-and-swap pela versão); o serviço do
// cadastro simples do cliente renova pelo vencimento que o usuário está vendo. Nunca renova os outros serviços.
export function pedidoDeRenovacao(k) {
  if (k.origem === 'CLIENTE_LEGADO') return { caminho: `/api/clientes/${k.clienteId}/renovar`, corpo: { vencimentoAtual: k.proximoVencimento } };
  return { caminho: `/api/contratacoes/${k.id}/pagamento`, corpo: { versao: k.versao } };
}

// "Hoje" no calendário do navegador (AAAA-MM-DD), só para sugerir o início do serviço; o servidor valida tudo de novo.
export function hojeLocal(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---- remoção ----
export function textoRemocao(ativos) {
  const servicos = ativos === 1 ? 'O serviço ativo deste cliente será cancelado e as cobranças pendentes, canceladas. ' : ativos > 1 ? `Os ${ativos} serviços ativos deste cliente serão cancelados e as cobranças pendentes, canceladas. ` : 'As cobranças pendentes serão canceladas. ';
  return `${servicos}Pagamentos e histórico financeiro são preservados. Os dados pessoais ficam retidos por 30 dias e depois são anonimizados, conforme a política de privacidade.`;
}
