import { hoje as hojeSP, somarDias } from '../lib/datas.js';

// ÚNICO lugar onde as métricas do Dashboard são definidas (a tela nunca recalcula nada). Tudo no dia de São Paulo.
//   total          clientes não removidos
//   inadimplentes  vencimento < hoje
//   ativos         sem vencimento OU vencimento >= hoje
//   expiram hoje   vencimento = hoje
//   recebido       cobranças PAGAS cujo pagamento caiu no mês atual
//   despesas       lançamentos do mês atual
//   lucro real     recebido − despesas (pode ser negativo)
//   a receber      valor do plano de quem vence até o último dia do mês (inclui os já vencidos)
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
    `SELECT c.vencimento, COALESCE(p.valor_centavos, 0) AS valor
       FROM clientes c LEFT JOIN produtos p ON p.id = c.produto_id
      WHERE c.owner_id = ? AND c.excluido_em IS NULL`
  ).all(contaId);

  const contadores = {
    total: clientes.length,
    inadimplentes: clientes.filter((c) => c.vencimento !== null && c.vencimento < hoje).length,
    ativos: clientes.filter((c) => c.vencimento === null || c.vencimento >= hoje).length,
    expiramHoje: clientes.filter((c) => c.vencimento === hoje).length,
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
      aReceberCentavos: clientes.filter((c) => c.vencimento !== null && c.vencimento <= fimMes).reduce((t, c) => t + c.valor, 0),
    },
    semana,
    transacoes,
  };
}
