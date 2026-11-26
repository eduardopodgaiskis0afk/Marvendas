import { hoje as hojeSP, somarDias } from '../lib/datas.js';

// ÚNICO lugar onde as métricas do Dashboard são definidas (a tela nunca recalcula nada). Tudo no dia de São Paulo.
// O cliente vale o PIOR serviço vivo (ATIVA ou AGENDADA): o vencimento dele é o mais próximo entre os serviços.
//   total          clientes não removidos
//   inadimplentes  pior vencimento < hoje
//   ativos         tem serviço vivo e (sem vencimento OU pior vencimento >= hoje)
//   expiram hoje   pior vencimento = hoje
//   sem serviço    nenhum serviço vivo (suspenso, cancelado, encerrado ou nunca contratou): conta à parte
//   recebido       cobranças PAGAS cujo pagamento caiu no mês atual
//   despesas       lançamentos do mês atual
//   lucro real     recebido − despesas (pode ser negativo)
//   a receber      soma dos valores dos serviços vivos que vencem até o último dia do mês (inclui os já vencidos)
const DIAS_SEMANA = 7;

// Cobrança paga guarda o instante em ISO (UTC); aqui vira o dia de calendário em São Paulo.
const diaSP = (instante) => hojeSP(new Date(instante));
const fimDoMes = (mes) => {
  const [a, m] = mes.split('-').map(Number);
  return somarDias(m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`, -1);
};

export function calcularDashboard(db, { contaId, agora = new Date(), comFinanceiro = false }) {
  const hoje = hojeSP(agora);
  const mes = hoje.slice(0, 7);
  const inicioMes = `${mes}-01`;
  const fimMes = fimDoMes(mes);

  const clientes = db.prepare(
    `SELECT (SELECT COUNT(*) FROM contratacoes k WHERE k.cliente_id = c.id AND k.status IN ('ATIVA', 'AGENDADA')) AS vivos,
            (SELECT MIN(k.proximo_vencimento) FROM contratacoes k WHERE k.cliente_id = c.id AND k.status IN ('ATIVA', 'AGENDADA')) AS vencimento
       FROM clientes c
      WHERE c.owner_id = ? AND c.excluido_em IS NULL`
  ).all(contaId);
  const servicos = db.prepare(
    `SELECT k.valor_centavos AS valor, k.proximo_vencimento AS vencimento
       FROM contratacoes k JOIN clientes c ON c.id = k.cliente_id
      WHERE k.owner_id = ? AND c.excluido_em IS NULL AND k.status IN ('ATIVA', 'AGENDADA') AND k.proximo_vencimento IS NOT NULL`
  ).all(contaId);
  const comServico = clientes.filter((c) => c.vivos > 0);

  const contadores = {
    total: clientes.length,
    inadimplentes: comServico.filter((c) => c.vencimento !== null && c.vencimento < hoje).length,
    ativos: comServico.filter((c) => c.vencimento === null || c.vencimento >= hoje).length,
    expiramHoje: comServico.filter((c) => c.vencimento === hoje).length,
    semServico: clientes.length - comServico.length,
  };
  if (!comFinanceiro) return { hoje, contadores, financeiro: null, semana: null, transacoes: null };

  // janela de dados: do mais antigo entre o início do mês e o início da semana (folga de 1 dia por causa do UTC)
  const inicioSemana = somarDias(hoje, -(DIAS_SEMANA - 1));
  const desde = somarDias(inicioMes < inicioSemana ? inicioMes : inicioSemana, -1);
  const pagas = db.prepare("SELECT valor_centavos AS valor, pago_em FROM cobrancas WHERE owner_id = ? AND estado = 'PAGA' AND pago_em >= ?")
    .all(contaId, desde).map((p) => ({ valor: p.valor, dia: diaSP(p.pago_em) }));
  const despesas = db.prepare('SELECT valor_centavos AS valor, data FROM despesas WHERE owner_id = ? AND excluida_em IS NULL AND data >= ?').all(contaId, desde);

  const soma = (lista) => lista.reduce((t, x) => t + x.valor, 0);
  const recebido = soma(pagas.filter((p) => p.dia >= inicioMes && p.dia <= fimMes));
  const despesasMes = soma(despesas.filter((d) => d.data >= inicioMes && d.data <= fimMes));

  const semana = Array.from({ length: DIAS_SEMANA }, (_, i) => {
    const data = somarDias(inicioSemana, i);
    const doDia = pagas.filter((p) => p.dia === data);
    const receita = soma(doDia);
    return { data, pedidos: doDia.length, receitaCentavos: receita, ganhosCentavos: receita - soma(despesas.filter((d) => d.data === data)) };
  });

  const transacoes = db.prepare(
    `SELECT b.id, b.valor_centavos AS valorCentavos, b.pago_em AS pagoEm, c.nome AS cliente, p.nome AS plano
       FROM cobrancas b JOIN clientes c ON c.id = b.cliente_id LEFT JOIN produtos p ON p.id = b.produto_id
      WHERE b.owner_id = ? AND b.estado = 'PAGA' ORDER BY b.pago_em DESC, b.id DESC LIMIT 10`
  ).all(contaId).map((t) => ({ ...t }));

  return {
    hoje,
    contadores,
    financeiro: {
      mes,
      recebidoCentavos: recebido,
      despesasCentavos: despesasMes,
      lucroCentavos: recebido - despesasMes,
      aReceberCentavos: servicos.filter((k) => k.vencimento <= fimMes).reduce((t, k) => t + k.valor, 0),
    },
    semana,
    transacoes,
  };
}
