import { formatarReais, reaisParaCentavos } from '../lib/dinheiro.js';

// Lógica pura do formulário de serviço (sem React): padrões do plano, montagem do corpo da API e rótulos.
// O servidor valida tudo de novo; aqui só se evita enviar lixo óbvio e se escrevem mensagens em português.
export const MODALIDADES = [
  { id: 'DATA_FIXA_MENSAL', rotulo: 'Mensal, em data fixa' },
  { id: 'INTERVALO_DIAS', rotulo: 'A cada N dias' },
  { id: 'INTERVALO_MESES', rotulo: 'A cada N meses' },
  { id: 'UNICA', rotulo: 'Pagamento único' },
  { id: 'PERSONALIZADA', rotulo: 'Datas personalizadas' },
];
export const VALIDADES_RAPIDAS = [7, 10, 15, 30, 45, 60, 90];
export const PERIODOS = [
  { id: 'INTEGRAL', rotulo: 'Integral (cobra o valor cheio)' },
  { id: 'PROPORCIONAL', rotulo: 'Proporcional (valor menor no 1º período)' },
  { id: 'CORTESIA', rotulo: 'Cortesia (1º período grátis)' },
];

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const BR = /^(\d{2})\/(\d{2})\/(\d{4})$/;

function dataReal(a, m, d) {
  const x = new Date(Date.UTC(a, m - 1, d));
  return x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
}

// "7, 3 1" → [7, 3, 1]; vazio → []; qualquer item que não seja inteiro ≥ 1 → null.
export function listaDeNumeros(texto) {
  const itens = String(texto ?? '').split(/[\s,;]+/).filter(Boolean);
  const nums = itens.map((i) => (/^\d{1,4}$/.test(i) ? Number(i) : NaN));
  return nums.every((n) => Number.isInteger(n) && n >= 1) ? nums : null;
}

// Datas em ISO ou DD/MM/AAAA separadas por vírgula, ; ou quebra de linha → ['AAAA-MM-DD']; inválida → null.
export function listaDeDatas(texto) {
  const itens = String(texto ?? '').split(/[\s,;]+/).filter(Boolean);
  const saida = [];
  for (const i of itens) {
    let a; let m; let d;
    const iso = ISO.exec(i);
    const br = BR.exec(i);
    if (iso) [, a, m, d] = iso.map(Number);
    else if (br) { d = Number(br[1]); m = Number(br[2]); a = Number(br[3]); } else return null;
    if (!dataReal(a, m, d)) return null;
    saida.push(`${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  return saida;
}

const reais = (v) => (Math.round(v * 100) / 100).toFixed(2).replace('.', ',');

// Estado inicial do formulário; com plano, preenche os padrões (que continuam editáveis).
export function formularioInicial(hojeData, plano) {
  const f = {
    produtoId: '', nomeServico: '', valor: '', inicio: hojeData, primeiroVencimento: hojeData, validadeInicio: '', validadeDias: '',
    modalidade: 'DATA_FIXA_MENSAL', diaFixo: '', intervalo: '', datas: '', periodoInicial: 'INTEGRAL', valorPrimeiro: '',
    antes: '3, 1', noVencimento: true, apos: '1, 3, 7',
  };
  if (!plano) return f;
  f.produtoId = String(plano.id);
  f.nomeServico = plano.nome;
  f.valor = reais(plano.valor);
  if (plano.modalidadePadrao) {
    f.modalidade = plano.modalidadePadrao;
    if (plano.diasValidade) f.validadeDias = String(plano.diasValidade);
    if (plano.intervaloPadrao) f.intervalo = String(plano.intervaloPadrao);
    if (plano.diaFixoPadrao) f.diaFixo = String(plano.diaFixoPadrao);
  } else if (plano.diasValidade === null || plano.diasValidade === undefined) f.modalidade = 'UNICA';
  else {
    f.validadeDias = String(plano.diasValidade);
    if (plano.diasValidade === 30 || plano.diasValidade === 31) f.modalidade = 'DATA_FIXA_MENSAL';
    else { f.modalidade = 'INTERVALO_DIAS'; f.intervalo = String(plano.diasValidade); }
  }
  return f;
}

const inteiroPositivo = (t, max) => (/^\d{1,4}$/.test(String(t).trim()) && Number(t) >= 1 && Number(t) <= max ? Number(t) : null);

// Formulário → corpo de POST /api/contratacoes/previa e /api/clientes/:id/contratacoes. Devolve { corpo } ou { erro }.
export function montarCorpo(f) {
  const corpo = {};
  const nome = f.nomeServico.trim();
  if (f.produtoId) corpo.produtoId = Number(f.produtoId);
  if (nome) corpo.nomeServico = nome;
  else if (!f.produtoId) return { erro: 'Informe o nome do serviço ou escolha um plano.' };

  const valor = reaisParaCentavos(f.valor);
  if (valor === null) return { erro: 'Informe o valor da cobrança (ex.: 100,00).' };
  corpo.valorCentavos = valor;

  if (!ISO.test(f.inicio)) return { erro: 'Informe a data de início do serviço.' };
  if (!ISO.test(f.primeiroVencimento)) return { erro: 'Informe a data do primeiro vencimento.' };
  if (f.primeiroVencimento < f.inicio) return { erro: 'O primeiro vencimento não pode ser antes do início do serviço.' };
  corpo.inicio = f.inicio;
  corpo.primeiroVencimento = f.primeiroVencimento;
  if (f.validadeInicio && !ISO.test(f.validadeInicio)) return { erro: 'Informe uma data válida para o início da validade.' };
  corpo.validadeInicio = f.validadeInicio || f.inicio;

  if (String(f.validadeDias).trim() === '') corpo.validadeDias = null;
  else {
    const v = inteiroPositivo(f.validadeDias, 3650);
    if (v === null) return { erro: 'A validade deve ser de 1 a 3650 dias.' };
    corpo.validadeDias = v;
  }

  corpo.modalidade = f.modalidade;
  if (f.modalidade === 'DATA_FIXA_MENSAL') {
    if (String(f.diaFixo).trim() === '') corpo.diaFixo = Number(f.primeiroVencimento.slice(8, 10));
    else {
      const d = inteiroPositivo(f.diaFixo, 31);
      if (d === null) return { erro: 'O dia fixo deve ficar entre 1 e 31.' };
      corpo.diaFixo = d;
    }
  } else if (f.modalidade === 'INTERVALO_DIAS' || f.modalidade === 'INTERVALO_MESES') {
    const n = inteiroPositivo(f.intervalo, f.modalidade === 'INTERVALO_DIAS' ? 3650 : 24);
    if (n === null) return { erro: `Informe o intervalo em ${f.modalidade === 'INTERVALO_DIAS' ? 'dias' : 'meses'} (número inteiro).` };
    corpo.intervalo = n;
  } else if (f.modalidade === 'PERSONALIZADA') {
    const datas = listaDeDatas(f.datas);
    if (datas === null) return { erro: 'Alguma data personalizada é inválida. Use DD/MM/AAAA, separadas por vírgula.' };
    if (datas.length === 0) return { erro: 'Informe ao menos uma data para a recorrência personalizada.' };
    corpo.datas = datas;
  }

  corpo.periodoInicial = f.periodoInicial;
  if (f.periodoInicial === 'PROPORCIONAL' && f.valorPrimeiro.trim() !== '') {
    const vp = reaisParaCentavos(f.valorPrimeiro);
    if (vp === null) return { erro: 'Informe o valor do primeiro período (ex.: 33,33) ou deixe em branco para calcular.' };
    corpo.valorPrimeiroCentavos = vp;
  }

  const antes = listaDeNumeros(f.antes);
  const apos = listaDeNumeros(f.apos);
  if (antes === null) return { erro: 'Avisos antes do vencimento: informe dias inteiros separados por vírgula (ex.: 7, 3, 1).' };
  if (apos === null) return { erro: 'Avisos depois do vencimento: informe dias inteiros separados por vírgula (ex.: 1, 3, 7).' };
  corpo.avisos = { antes, noVencimento: f.noVencimento === true, apos };
  return { corpo };
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
export function resumoDaRecorrencia(k) {
  switch (k.modalidade) {
    case 'DATA_FIXA_MENSAL': return `Todo dia ${k.diaFixo}`;
    case 'INTERVALO_DIAS': return `A cada ${plural(k.intervalo, 'dia', 'dias')}`;
    case 'INTERVALO_MESES': return `A cada ${plural(k.intervalo, 'mês', 'meses')}`;
    case 'UNICA': return 'Pagamento único';
    case 'PERSONALIZADA': return `Datas personalizadas (${k.datas?.length ?? 0})`;
    default: return '—';
  }
}

const STATUS = {
  AGENDADA: { texto: 'Agendado', tom: 'primario' },
  ATIVA: { texto: 'Ativo', tom: 'sucesso' },
  SUSPENSA: { texto: 'Suspenso', tom: 'alerta' },
  CANCELADA: { texto: 'Cancelado', tom: 'perigo' },
  ENCERRADA: { texto: 'Encerrado', tom: 'neutro' },
};
export const rotuloStatus = (s) => STATUS[s] ?? { texto: s, tom: 'neutro' };

export const ROTULO_TIPO = { NORMAL: 'Cobrança', CORTESIA: 'Cortesia (grátis)', PROPORCIONAL: 'Proporcional' };

// ---- S5b: edição com escopo, histórico legível ----
const brData = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// Serviço (como a API entrega) → estado do formulário de edição.
export function formularioDeEdicao(k) {
  return {
    nomeServico: k.nomeServico, valor: reais(k.valorCentavos / 100), inicio: k.inicio, proximoVencimento: k.proximoVencimento ?? '',
    validadeDias: k.validadeDias === null ? '' : String(k.validadeDias), modalidade: k.modalidade, diaFixo: k.diaFixo === null || k.diaFixo === undefined ? '' : String(k.diaFixo),
    intervalo: k.intervalo === null || k.intervalo === undefined ? '' : String(k.intervalo), datas: (k.datas ?? []).map(brData).join(', '),
    antes: k.avisos.antes.join(', '), noVencimento: k.avisos.noVencimento, apos: k.avisos.apos.join(', '),
  };
}

const mesmaLista = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Formulário de edição → corpo do PATCH (só o que mudou). O escopo decide o que é permitido:
// "só a próxima" aceita apenas valor e vencimento; o resto vale daqui para frente.
export function montarAlteracao(k, f, escopo, motivoTexto) {
  if (escopo !== 'PROXIMA' && escopo !== 'FUTURAS') return { erro: 'Diga se a alteração vale só para a próxima cobrança ou também para as futuras.' };
  const motivo = String(motivoTexto ?? '').trim();
  if (motivo.length > 200) return { erro: 'O motivo pode ter até 200 caracteres.' };
  const corpo = { versao: k.versao, escopo };
  const futuras = {}; // mudanças que só valem para as futuras

  const valor = reaisParaCentavos(f.valor);
  if (valor === null) return { erro: 'Informe o valor da cobrança (ex.: 100,00).' };
  if (valor !== k.valorCentavos) corpo.valorCentavos = valor;

  if (!ISO.test(f.proximoVencimento)) return { erro: 'Informe a data do próximo vencimento.' };
  if (f.proximoVencimento !== k.proximoVencimento) corpo.proximoVencimento = f.proximoVencimento;

  const nome = f.nomeServico.trim();
  if (!nome || nome.length > 80) return { erro: 'O nome do serviço deve ter de 1 a 80 caracteres.' };
  if (nome !== k.nomeServico) futuras.nomeServico = nome;

  if (f.inicio !== k.inicio) {
    if (!ISO.test(f.inicio)) return { erro: 'Informe uma data de início válida.' };
    futuras.inicio = f.inicio;
  }
  const semValidade = String(f.validadeDias).trim() === '';
  const dias = semValidade ? null : inteiroPositivo(f.validadeDias, 3650);
  if (!semValidade && dias === null) return { erro: 'A validade deve ser de 1 a 3650 dias.' };
  if (dias !== k.validadeDias) futuras.validadeDias = dias;

  // recorrência: só entra se algo dela mudou; manda a modalidade e o parâmetro dela
  let regraMudou = f.modalidade !== k.modalidade;
  const regra = { modalidade: f.modalidade };
  if (f.modalidade === 'DATA_FIXA_MENSAL') {
    if (String(f.diaFixo).trim() !== '') {
      const d = inteiroPositivo(f.diaFixo, 31);
      if (d === null) return { erro: 'O dia fixo deve ficar entre 1 e 31.' };
      regra.diaFixo = d;
      if (d !== k.diaFixo) regraMudou = true;
    }
  } else if (f.modalidade === 'INTERVALO_DIAS' || f.modalidade === 'INTERVALO_MESES') {
    const n = inteiroPositivo(f.intervalo, f.modalidade === 'INTERVALO_DIAS' ? 3650 : 24);
    if (n === null) return { erro: `Informe o intervalo em ${f.modalidade === 'INTERVALO_DIAS' ? 'dias' : 'meses'} (número inteiro).` };
    regra.intervalo = n;
    if (n !== k.intervalo) regraMudou = true;
  } else if (f.modalidade === 'PERSONALIZADA') {
    const datas = listaDeDatas(f.datas);
    if (datas === null || datas.length === 0) return { erro: 'Informe datas personalizadas válidas (DD/MM/AAAA, separadas por vírgula).' };
    regra.datas = datas;
    if (!mesmaLista(datas, k.datas ?? [])) regraMudou = true;
  }
  if (regraMudou) Object.assign(futuras, regra);

  const antes = listaDeNumeros(f.antes);
  const apos = listaDeNumeros(f.apos);
  if (antes === null) return { erro: 'Avisos antes do vencimento: informe dias inteiros separados por vírgula (ex.: 7, 3, 1).' };
  if (apos === null) return { erro: 'Avisos depois do vencimento: informe dias inteiros separados por vírgula (ex.: 1, 3, 7).' };
  const ordenar = (l, desc) => [...l].sort((a, b) => (desc ? b - a : a - b));
  if (!mesmaLista(ordenar(antes, true), k.avisos.antes) || !mesmaLista(ordenar(apos, false), k.avisos.apos) || f.noVencimento !== k.avisos.noVencimento) {
    futuras.avisos = { antes, noVencimento: f.noVencimento === true, apos };
  }

  if (Object.keys(futuras).length > 0) {
    if (escopo === 'PROXIMA') return { erro: 'Só o valor e o vencimento podem valer apenas para a próxima cobrança. Para mudar o resto, escolha "também as futuras".' };
    Object.assign(corpo, futuras);
  }
  if (Object.keys(corpo).length === 2) return { erro: 'Nada foi alterado.' };
  if (motivo) corpo.motivo = motivo;
  return { corpo };
}

const lerLista = (v) => { try { return JSON.parse(v).join(', ') || 'nenhum'; } catch { return v; } };
const CAMPOS_HISTORICO = {
  valor_centavos: ['Valor alterado', (v) => formatarReais(Number(v))],
  proximo_vencimento: ['Próximo vencimento alterado', brData],
  nome_servico: ['Nome alterado', (v) => v],
  validade_dias: ['Validade alterada', (v) => `${v} dias`],
  validade_inicio: ['Início da validade alterado', brData],
  inicio: ['Início alterado', brData],
  modalidade: ['Recorrência alterada', (v) => MODALIDADES.find((m) => m.id === v)?.rotulo ?? v],
  dia_fixo: ['Dia fixo alterado', (v) => v],
  intervalo: ['Intervalo alterado', (v) => v],
  datas_personalizadas: ['Datas personalizadas alteradas', (v) => { try { return JSON.parse(v).map(brData).join(', '); } catch { return v; } }],
  politica_atraso: ['Política de atraso alterada', (v) => v],
  aviso_antes: ['Avisos antes do vencimento alterados', lerLista],
  aviso_no_vencimento: ['Aviso no vencimento alterado', (v) => (v === '1' ? 'ligado' : 'desligado')],
  aviso_apos: ['Avisos depois do vencimento alterados', lerLista],
  status: ['Situação alterada', (v) => rotuloStatus(v).texto],
  valor_proxima_cobranca: ['Valor só da próxima cobrança', (v) => formatarReais(Number(v))],
};
const ACOES_HISTORICO = { SUSPENSA: 'Serviço suspenso', REATIVADA: 'Serviço reativado', CANCELADA: 'Serviço cancelado' };
const sufixoEscopo = (e) => (e === 'PROXIMA' ? ' · vale só para a próxima cobrança' : e === 'FUTURAS' ? ' · vale para as futuras' : '');

// Linha do histórico (como a API entrega) → { titulo, detalhe } em português.
export function descreverHistorico(h) {
  const fim = `${sufixoEscopo(h.escopo)}${h.motivo ? ` · Motivo: ${h.motivo}` : ''}`;
  if (h.acao === 'CRIADA') {
    let r;
    try { r = JSON.parse(h.depois ?? '{}'); } catch { r = {}; }
    const partes = [];
    if (Number.isInteger(r.valorCentavos)) partes.push(formatarReais(r.valorCentavos));
    if (typeof r.primeiroVencimento === 'string') partes.push(`1º vencimento ${brData(r.primeiroVencimento)}`);
    return { titulo: 'Serviço criado', detalhe: partes.join(' · ') };
  }
  if (ACOES_HISTORICO[h.acao]) return { titulo: ACOES_HISTORICO[h.acao], detalhe: h.motivo ? `Motivo: ${h.motivo}` : '' };
  if (h.acao === 'COBRANCA_GERADA' && h.campo === 'cobranca_agrupada') return { titulo: 'Cobrança agrupada', detalhe: `Incluído na cobrança agrupada nº ${h.depois}. O valor e o vencimento deste serviço continuam os dele.` };
  if (h.acao === 'COBRANCA_SUBSTITUIDA') return { titulo: 'Cobrança substituída', detalhe: `A cobrança nº ${h.antes} foi trocada pela nº ${h.depois}${fim}` };
  const cob = /^cobranca:\d+:(.+)$/.exec(h.campo ?? '');
  if (cob) {
    const fmt = cob[1] === 'valor_centavos' ? (v) => formatarReais(Number(v)) : cob[1] === 'vencimento_ref' ? brData : (v) => (v === 'CANCELADA' ? 'cancelada' : v);
    return { titulo: cob[1] === 'estado' ? 'Cobrança pendente cancelada' : 'Cobrança pendente atualizada', detalhe: `${fmt(h.antes)} → ${fmt(h.depois)}${fim}` };
  }
  const def = CAMPOS_HISTORICO[h.campo];
  if (!def) return { titulo: 'Alteração', detalhe: `${h.antes ?? '—'} → ${h.depois ?? '—'}${fim}` };
  const [titulo, fmt] = def;
  return { titulo, detalhe: `${h.antes === null ? '—' : fmt(h.antes)} → ${h.depois === null ? '—' : fmt(h.depois)}${fim}` };
}

export function mensagemCobranca(acao) {
  if (acao === 'atualizada') return 'A cobrança pendente foi atualizada.';
  if (acao === 'substituida') return 'A cobrança que já tinha tentativa de pagamento foi substituída por uma nova.';
  if (acao === 'em_revisao') return 'Há uma cobrança em revisão manual: ela não foi alterada.';
  return '';
}
