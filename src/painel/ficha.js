// Lógica pura da ficha do cliente e do detalhe do serviço (sem React). O servidor decide o que cada um vê; aqui só se organiza.

// Cobranças de UM serviço (já vêm só dele): pagas (da mais recente para a mais antiga) e pendentes (vencimento mais próximo primeiro).
export function separarCobrancas(lista) {
  const cobrancas = Array.isArray(lista) ? lista : [];
  const pagas = cobrancas.filter((c) => c.estado === 'PAGA').sort((a, b) => String(b.pagoEm ?? '').localeCompare(String(a.pagoEm ?? '')) || b.id - a.id);
  const pendentes = cobrancas.filter((c) => c.estado === 'PENDENTE' || c.estado === 'REVISAO_MANUAL').sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.id - b.id);
  return { pagas, pendentes };
}

// Renovações = pagamentos que avançaram o vencimento (histórico do serviço, ação RENOVADA). Mais recente primeiro.
export function renovacoesDe(historico) {
  return (Array.isArray(historico) ? historico : []).filter((h) => h.acao === 'RENOVADA').sort((a, b) => String(b.em).localeCompare(String(a.em)) || b.id - a.id);
}

// Situação do cliente (a mesma do Dashboard, que vem do servidor): rótulo e tom do selo.
export const STATUS_CLIENTE = {
  ATIVO: { texto: 'Ativo', tom: 'sucesso' },
  EXPIRA_HOJE: { texto: 'Vence hoje', tom: 'alerta' },
  INADIMPLENTE: { texto: 'Vencido', tom: 'perigo' },
  SEM_SERVICO: { texto: 'Sem serviço ativo', tom: 'neutro' },
};
export const rotuloStatusCliente = (s) => STATUS_CLIENTE[s] ?? { texto: s ?? '—', tom: 'neutro' };

// "2 ativos de 3" / "1 serviço" / "nenhum serviço"
export function textoServicos({ ativos, total }) {
  if (total === 0) return 'Nenhum serviço';
  const s = (n) => `${n} ${n === 1 ? 'serviço' : 'serviços'}`;
  return ativos === total ? s(total) : `${ativos} ${ativos === 1 ? 'ativo' : 'ativos'} de ${s(total)}`;
}

// "Faltam 15 dias para o vencimento" / "Vence hoje" / "Venceu há 3 dias" (diasRestantes vem do servidor, no dia de São Paulo).
// Só para serviços vivos com vencimento; senão null.
export function prazoDoServico(k) {
  if (!k || (k.status !== 'ATIVA' && k.status !== 'AGENDADA') || !Number.isInteger(k.diasRestantes)) return null;
  const d = k.diasRestantes;
  if (d === 0) return 'Vence hoje';
  if (d === 1) return 'Falta 1 dia para o vencimento';
  if (d > 1) return `Faltam ${d} dias para o vencimento`;
  return `Venceu há ${Math.abs(d)} ${Math.abs(d) === 1 ? 'dia' : 'dias'}`;
}
