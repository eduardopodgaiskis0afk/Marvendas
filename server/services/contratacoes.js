import { dataValida, diferencaDias } from '../lib/datas.js';
import { dataDeGeracao } from '../lib/contratacoes.js';
import {
  POLITICAS, gerarCalendario, politicaPadrao, proximoVencimento, validarRegra, valorProporcional,
} from '../lib/recorrencia.js';

// Regras de negócio das contratações (S3). O plano só PREENCHE padrões; cada campo pode ser personalizado por cliente.
// Tudo é validado aqui, no servidor; o front só ajuda a digitar. Datas são de calendário (fuso da empresa).
export const VALOR_MAX = 99_999_999;
const ANO_MIN = 2020;
const ANO_MAX = 2100;
const AVISOS_LISTA_MAX = 10;
const AVISOS_CICLO_MAX = 12;
export const PERIODOS_INICIAIS = Object.freeze(['INTEGRAL', 'PROPORCIONAL', 'CORTESIA']);
export const STATUS_VALIDOS = Object.freeze(['AGENDADA', 'ATIVA', 'SUSPENSA', 'CANCELADA', 'ENCERRADA']);

const nulo = (v) => v === undefined || v === null;
export const inteiro = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
export const dataNoIntervalo = (d) => dataValida(d) && Number(d.slice(0, 4)) >= ANO_MIN && Number(d.slice(0, 4)) <= ANO_MAX;

function lerLista(valor, padrao, max, rotulo) {
  if (nulo(valor)) return { lista: padrao };
  if (!Array.isArray(valor) || valor.length > AVISOS_LISTA_MAX || !valor.every((n) => inteiro(n, 1, max))) {
    return { erro: `Avisos ${rotulo}: informe até ${AVISOS_LISTA_MAX} números inteiros de 1 a ${max}.` };
  }
  if (new Set(valor).size !== valor.length) return { erro: `Avisos ${rotulo}: há dias repetidos.` };
  return { lista: [...valor] };
}

export function lerAvisos(entrada) {
  if (nulo(entrada)) entrada = {};
  if (typeof entrada !== 'object' || Array.isArray(entrada)) return { erro: 'Os avisos devem ser um objeto.' };
  const antes = lerLista(entrada.antes, [3, 1], 60, 'antes do vencimento');
  if (antes.erro) return antes;
  const apos = lerLista(entrada.apos, [1, 3, 7], 90, 'depois do vencimento');
  if (apos.erro) return apos;
  if (!nulo(entrada.noVencimento) && typeof entrada.noVencimento !== 'boolean') return { erro: 'Aviso no vencimento deve ser sim ou não.' };
  const noVencimento = entrada.noVencimento ?? true;
  if (antes.lista.length + apos.lista.length + (noVencimento ? 1 : 0) > AVISOS_CICLO_MAX) {
    return { erro: `No máximo ${AVISOS_CICLO_MAX} mensagens por ciclo (proteção do seu número de WhatsApp).` };
  }
  return { avisos: { antes: antes.lista.sort((a, b) => b - a), noVencimento, apos: apos.lista.sort((a, b) => a - b) } };
}

// Converte o corpo da requisição em dados validados. `produto` = linha do plano-modelo (ou null). Devolve { dados } ou { erro }.
export function interpretarContratacao(corpo, { produto, hojeData }) {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) return { erro: 'Envie os dados do serviço.' };
  const c = corpo;

  let nome;
  if (nulo(c.nomeServico)) nome = produto ? produto.nome.trim().slice(0, 80) : null;
  else if (typeof c.nomeServico === 'string' && c.nomeServico.trim().length >= 1 && c.nomeServico.trim().length <= 80) nome = c.nomeServico.trim();
  else return { erro: 'O nome do serviço deve ter de 1 a 80 caracteres.' };
  if (nome === null) return { erro: 'Informe o plano ou o nome do serviço.' };

  const valor = nulo(c.valorCentavos) ? produto?.valor_centavos : c.valorCentavos;
  if (!inteiro(valor, 0, VALOR_MAX)) return { erro: 'Informe o valor do serviço em centavos (inteiro, até 999.999,99).' };

  const inicio = c.inicio ?? hojeData;
  if (!dataNoIntervalo(inicio)) return { erro: 'Informe uma data de início válida.' };
  const primeiro = c.primeiroVencimento ?? inicio;
  if (!dataNoIntervalo(primeiro)) return { erro: 'Informe um primeiro vencimento válido.' };
  if (primeiro < inicio) return { erro: 'O primeiro vencimento não pode ser antes do início do serviço.' };
  const validadeInicio = c.validadeInicio ?? inicio;
  if (!dataNoIntervalo(validadeInicio)) return { erro: 'Informe uma data de início da validade válida.' };

  const validadeDias = c.validadeDias === undefined ? (produto?.dias_validade ?? null) : c.validadeDias;
  if (validadeDias !== null && !inteiro(validadeDias, 1, 3650)) return { erro: 'A validade deve ser de 1 a 3650 dias.' };

  // recorrência: o que o admin informou > padrões do plano > derivado da validade do plano
  let modalidade = c.modalidade;
  if (nulo(modalidade)) {
    if (produto?.modalidade_padrao) modalidade = produto.modalidade_padrao;
    else if (produto) modalidade = produto.dias_validade === null ? 'UNICA' : 'INTERVALO_DIAS';
    else return { erro: 'Informe a modalidade de recorrência.' };
  }
  const diaFixo = nulo(c.diaFixo) ? (produto?.dia_fixo_padrao ?? Number(primeiro.slice(8, 10))) : c.diaFixo;
  const intervalo = nulo(c.intervalo) ? (produto?.intervalo_padrao ?? (modalidade === 'INTERVALO_DIAS' ? produto?.dias_validade : undefined)) : c.intervalo;
  const { regra, erro: erroRegra } = validarRegra({ modalidade, diaFixo, intervalo, datas: c.datas });
  if (erroRegra) return { erro: erroRegra };
  if (regra.modalidade === 'PERSONALIZADA' && !regra.datas.every((d) => d > primeiro)) return { erro: 'As datas personalizadas devem ser depois do primeiro vencimento.' };

  const periodoInicial = c.periodoInicial ?? 'INTEGRAL';
  if (!PERIODOS_INICIAIS.includes(periodoInicial)) return { erro: 'Período inicial inválido.' };
  if (periodoInicial !== 'INTEGRAL' && regra.modalidade === 'UNICA') return { erro: 'Cortesia ou valor proporcional exigem uma recorrência (não valem para pagamento único).' };
  let valorPrimeiro = null;
  if (periodoInicial === 'PROPORCIONAL') {
    valorPrimeiro = nulo(c.valorPrimeiroCentavos)
      ? valorProporcional({ valorCentavos: valor, inicio, primeiroVencimento: primeiro, regra })
      : c.valorPrimeiroCentavos;
    if (!inteiro(valorPrimeiro, 0, VALOR_MAX)) return { erro: 'Informe o valor do primeiro período em centavos.' };
  }

  const politica = c.politicaAtraso ?? politicaPadrao(regra.modalidade);
  if (!POLITICAS.includes(politica)) return { erro: 'Política de atraso inválida.' };

  const av = lerAvisos(c.avisos);
  if (av.erro) return av;

  // cortesia: o 1º período é de graça; a primeira cobrança é a do ciclo seguinte
  const proximo = periodoInicial === 'CORTESIA' ? proximoVencimento(regra, primeiro) : primeiro;
  if (proximo === null) return { erro: 'Sem ciclo seguinte para cobrar depois da cortesia.' };

  return {
    dados: {
      produtoId: produto?.id ?? null, nome, valor, inicio, validadeInicio, primeiro, proximo, regra, validadeDias, periodoInicial, valorPrimeiro,
      politica, avisos: av.avisos, status: inicio > hojeData ? 'AGENDADA' : 'ATIVA',
    },
  };
}

// Próximos vencimentos com o valor de cada um (mesmo motor que a criação usa).
export function montarPrevia(dados, quantidade = 6) {
  const { regra, primeiro, proximo, periodoInicial, valor, valorPrimeiro } = dados;
  const linhas = [];
  if (periodoInicial === 'CORTESIA') linhas.push({ vencimento: primeiro, valorCentavos: 0, tipo: 'CORTESIA' });
  else if (periodoInicial === 'PROPORCIONAL') linhas.push({ vencimento: primeiro, valorCentavos: valorPrimeiro, tipo: 'PROPORCIONAL' });
  // onde começam as cobranças "normais": integral = no primeiro vencimento; proporcional = no seguinte; cortesia = o próximo já calculado
  const inicioNormais = periodoInicial === 'INTEGRAL' ? primeiro : periodoInicial === 'PROPORCIONAL' ? proximoVencimento(regra, primeiro) : proximo;
  const faltam = quantidade - linhas.length;
  if (faltam > 0 && inicioNormais !== null) {
    for (const vencimento of gerarCalendario(regra, inicioNormais, faltam)) linhas.push({ vencimento, valorCentavos: valor, tipo: 'NORMAL' });
  }
  return {
    calendario: linhas.slice(0, quantidade),
    proximoVencimento: proximo,
    cobrancaGeradaEm: dataDeGeracao({ inicio: dados.inicio, vencimento: proximo, antes: dados.avisos.antes }),
  };
}

const json = (t) => { try { return JSON.parse(t); } catch { return []; } };
const paraIso = (s) => (s ? `${s.replace(' ', 'T')}Z` : null);

export function contratacaoParaApi(k, hojeData) {
  const antes = json(k.aviso_antes);
  const viva = k.status === 'ATIVA' || k.status === 'AGENDADA';
  return {
    id: k.id,
    clienteId: k.cliente_id,
    produtoId: k.produto_id,
    origem: k.origem,
    nomeServico: k.nome_servico,
    valorCentavos: k.valor_centavos,
    inicio: k.inicio,
    validadeInicio: k.validade_inicio,
    primeiroVencimento: k.primeiro_vencimento,
    proximoVencimento: k.proximo_vencimento,
    modalidade: k.modalidade,
    diaFixo: k.dia_fixo,
    intervalo: k.intervalo,
    datas: k.datas_personalizadas === null ? null : json(k.datas_personalizadas),
    validadeDias: k.validade_dias,
    periodoInicial: k.periodo_inicial,
    valorPrimeiroCentavos: k.valor_primeiro_centavos,
    politicaAtraso: k.politica_atraso,
    avisos: { antes, noVencimento: k.aviso_no_vencimento === 1, apos: json(k.aviso_apos) },
    status: k.status,
    versao: k.versao,
    diasRestantes: k.proximo_vencimento ? diferencaDias(hojeData, k.proximo_vencimento) : null,
    cobrancaGeradaEm: viva && k.proximo_vencimento ? dataDeGeracao({ inicio: k.inicio, vencimento: k.proximo_vencimento, antes }) : null,
    criadaEm: paraIso(k.criada_em),
  };
}

export function criarServicoContratacoes(db) {
  const inserir = db.prepare(
    `INSERT INTO contratacoes (owner_id, cliente_id, produto_id, origem, nome_servico, valor_centavos, inicio, validade_inicio, primeiro_vencimento,
        proximo_vencimento, modalidade, dia_fixo, intervalo, datas_personalizadas, validade_dias, periodo_inicial, valor_primeiro_centavos,
        politica_atraso, aviso_antes, aviso_no_vencimento, aviso_apos, status)
     VALUES (?, ?, ?, 'MANUAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const historico = db.prepare(
    `INSERT INTO contratacao_historico (owner_id, contratacao_id, usuario_id, em, acao, campo, antes, depois, motivo)
     VALUES (?, ?, ?, ?, 'CRIADA', NULL, NULL, ?, NULL)`
  );
  const duplicada = db.prepare(
    `SELECT id FROM contratacoes
      WHERE owner_id = ? AND cliente_id = ? AND origem = 'MANUAL' AND nome_servico = ? AND valor_centavos = ? AND inicio = ?
        AND primeiro_vencimento = ? AND modalidade = ? AND status IN ('AGENDADA', 'ATIVA', 'SUSPENSA')`
  );
  const porId = db.prepare('SELECT * FROM contratacoes WHERE id = ? AND owner_id = ?');
  const doCliente = db.prepare('SELECT * FROM contratacoes WHERE cliente_id = ? AND owner_id = ? ORDER BY id DESC');
  const todas = db.prepare('SELECT * FROM contratacoes WHERE owner_id = ? ORDER BY id DESC LIMIT 500');
  const porStatus = db.prepare('SELECT * FROM contratacoes WHERE owner_id = ? AND status = ? ORDER BY id DESC LIMIT 500');

  return {
    // Cria a contratação (e o histórico) numa transação. NÃO gera cobrança.
    criar(dono, clienteId, d, usuarioId, agora) {
      const dup = duplicada.get(dono, clienteId, d.nome, d.valor, d.inicio, d.primeiro, d.regra.modalidade);
      if (dup) return { duplicada: dup.id };
      db.exec('BEGIN IMMEDIATE');
      try {
        const info = inserir.run(
          dono, clienteId, d.produtoId, d.nome, d.valor, d.inicio, d.validadeInicio, d.primeiro, d.proximo, d.regra.modalidade,
          d.regra.diaFixo ?? null, d.regra.intervalo ?? null, d.regra.datas ? JSON.stringify(d.regra.datas) : null, d.validadeDias, d.periodoInicial,
          d.valorPrimeiro, d.politica, JSON.stringify(d.avisos.antes), d.avisos.noVencimento ? 1 : 0, JSON.stringify(d.avisos.apos), d.status,
        );
        const id = Number(info.lastInsertRowid);
        historico.run(dono, id, usuarioId, agora.toISOString(), JSON.stringify({ modalidade: d.regra.modalidade, valorCentavos: d.valor, primeiroVencimento: d.primeiro, periodoInicial: d.periodoInicial }));
        db.exec('COMMIT');
        return { id };
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    porId: (dono, id) => porId.get(id, dono),
    doCliente: (dono, clienteId) => doCliente.all(clienteId, dono),
    listar: (dono, { status, clienteId } = {}) => {
      if (status) return porStatus.all(dono, status).filter((k) => clienteId === undefined || k.cliente_id === clienteId);
      const linhas = todas.all(dono);
      return clienteId === undefined ? linhas : linhas.filter((k) => k.cliente_id === clienteId);
    },
  };
}

