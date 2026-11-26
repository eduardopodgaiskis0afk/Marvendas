import { diferencaDias, hoje as hojeSP, somarDias } from '../lib/datas.js';
import { lerContato } from '../lib/protecao-dados.js';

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

// Situação do cliente (a MESMA para os contadores e para as listas): o pior vencimento entre os serviços vivos decide.
export function situacaoDoCliente({ vivos, vencimento }, hoje) {
  if (!vivos) return 'SEM_SERVICO';
  if (vencimento === null || vencimento === undefined) return 'ATIVO';
  if (vencimento < hoje) return 'INADIMPLENTE';
  if (vencimento === hoje) return 'EXPIRA_HOJE';
  return 'ATIVO';
}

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
  const situacoes = clientes.map((c) => situacaoDoCliente(c, hoje));
  const conta = (...tipos) => situacoes.filter((x) => tipos.includes(x)).length;
  const contadores = {
    total: clientes.length,
    inadimplentes: conta('INADIMPLENTE'),
    ativos: conta('ATIVO', 'EXPIRA_HOJE'),
    expiramHoje: conta('EXPIRA_HOJE'),
    semServico: conta('SEM_SERVICO'),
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

// ---------- listas dos cartões (U2) ----------
// Cada cartão do Dashboard abre uma lista. Usam a MESMA `situacaoDoCliente` dos contadores: o número do cartão bate com os
// clientes distintos da lista. Dinheiro só para quem tem permissão financeira (senão `null`).
export const TIPOS_LISTA = Object.freeze(['total', 'inadimplentes', 'ativos', 'expiram-hoje']);
const LIMITE_LINHAS = 5000;

export function listarDashboard(db, { contaId, tipo, agora = new Date(), comFinanceiro = false, cripto }) {
  if (!TIPOS_LISTA.includes(tipo)) throw new Error('tipo inválido');
  const hoje = hojeSP(agora);
  const dinheiro = (v) => (comFinanceiro ? v : null);
  const clientes = db.prepare(
    `SELECT c.id, c.owner_id, c.nome, c.contato,
            (SELECT COUNT(*) FROM contratacoes k WHERE k.cliente_id = c.id AND k.status IN ('ATIVA', 'AGENDADA')) AS vivos,
            (SELECT MIN(k.proximo_vencimento) FROM contratacoes k WHERE k.cliente_id = c.id AND k.status IN ('ATIVA', 'AGENDADA')) AS vencimento
       FROM clientes c WHERE c.owner_id = ? AND c.excluido_em IS NULL ORDER BY c.nome COLLATE NOCASE, c.id`
  ).all(contaId).map((c) => ({ ...c, situacao: situacaoDoCliente(c, hoje) }));
  const contatoDe = (c) => { const { contato } = lerContato(cripto, c); return contato; };

  if (tipo === 'total') {
    return { tipo, hoje, linhas: clientes.slice(0, LIMITE_LINHAS).map((c) => ({ clienteId: c.id, nome: c.nome, contato: contatoDe(c), servicos: c.vivos, status: c.situacao, proximoVencimento: c.vencimento })) };
  }

  if (tipo === 'ativos') {
    const nomes = db.prepare("SELECT nome_servico AS nome FROM contratacoes WHERE cliente_id = ? AND status IN ('ATIVA', 'AGENDADA') ORDER BY proximo_vencimento IS NULL, proximo_vencimento, id");
    const alvo = clientes.filter((c) => c.situacao === 'ATIVO' || c.situacao === 'EXPIRA_HOJE').slice(0, LIMITE_LINHAS);
    return { tipo, hoje, linhas: alvo.map((c) => ({ clienteId: c.id, nome: c.nome, contato: contatoDe(c), servicos: c.vivos, nomesServicos: nomes.all(c.id).map((x) => x.nome), status: c.situacao, proximoVencimento: c.vencimento })) };
  }

  // serviços vivos dos clientes do cartão, com a cobrança em aberto (se já existe) e o valor que vale para ela
  const servicos = db.prepare(
    `SELECT k.id AS servicoId, k.nome_servico AS servico, k.status AS statusServico, k.proximo_vencimento AS vencimento, k.valor_centavos AS valorServico,
            b.estado AS estadoCobranca, b.valor_centavos AS valorCobranca,
            (SELECT a.valor_centavos FROM contratacao_ajustes a WHERE a.contratacao_id = k.id AND a.aplicado_em IS NULL AND a.descartado_em IS NULL) AS valorAjuste
       FROM contratacoes k
       LEFT JOIN cobrancas b ON b.contratacao_id = k.id AND b.vencimento_ref = k.proximo_vencimento AND b.estado IN ('PENDENTE', 'REVISAO_MANUAL')
      WHERE k.cliente_id = ? AND k.status IN ('ATIVA', 'AGENDADA') AND k.proximo_vencimento IS NOT NULL
      ORDER BY k.proximo_vencimento, k.id`
  );
  const linhas = [];
  for (const c of clientes) {
    if (tipo === 'inadimplentes' ? c.situacao !== 'INADIMPLENTE' : c.situacao !== 'EXPIRA_HOJE') continue;
    for (const k of servicos.all(c.id)) {
      if (tipo === 'inadimplentes' ? !(k.vencimento < hoje) : k.vencimento !== hoje) continue;
      const estado = k.estadoCobranca ?? 'SEM_COBRANCA';
      if (tipo === 'inadimplentes') {
        linhas.push({ clienteId: c.id, nome: c.nome, servicoId: k.servicoId, servico: k.servico, valorCentavos: dinheiro(k.valorCobranca ?? k.valorAjuste ?? k.valorServico), vencimento: k.vencimento, diasAtraso: diferencaDias(k.vencimento, hoje), statusCobranca: estado });
      } else {
        linhas.push({ clienteId: c.id, nome: c.nome, servicoId: k.servicoId, servico: k.servico, dataExpiracao: k.vencimento, statusServico: k.statusServico, situacaoPagamento: estado });
      }
      if (linhas.length >= LIMITE_LINHAS) return { tipo, hoje, linhas };
    }
  }
  if (tipo === 'inadimplentes') linhas.sort((a, b) => (a.vencimento < b.vencimento ? -1 : a.vencimento > b.vencimento ? 1 : a.nome.localeCompare(b.nome)));
  return { tipo, hoje, linhas };
}
