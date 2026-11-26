// Modelos de mensagem (T27). Texto com variáveis {nome}; NADA além disso: sem lógica, sem HTML, sem expressões.
// A mensagem é montada no ENVIO com dados da cobrança; o que vem dos dados nunca é interpretado de novo.
export const VARIAVEIS = Object.freeze(['nome', 'servico', 'plano', 'data', 'valor', 'dias_restantes', 'link_pagamento', 'empresa']);
export const LIMITE_COM_IMAGEM = 1024; // legenda de imagem no WhatsApp
export const LIMITE_SEM_IMAGEM = 4096;
export const FORMATOS_DATA = Object.freeze(['DD/MM/AAAA', 'DD-MM-AAAA', 'AAAA-MM-DD']);

// Tamanho máximo de cada variável (para o pior caso do comprimento). Nome do cliente até 100; serviço/plano/empresa até 80.
const MAXIMO = { nome: 100, servico: 80, plano: 80, data: 10, valor: 13, dias_restantes: 5, link_pagamento: 120, empresa: 80 };

const ATRASO = /^dias_atraso_([1-9]\d?)$/;
const FUTURO = /^dias_futuro_([1-9]\d?)$/;
export function finalidadeValida(f) {
  if (typeof f !== 'string') return false;
  if (f === 'cobranca_manual' || f === 'vencimento_hoje' || f === 'pagamento_confirmado') return true;
  const a = ATRASO.exec(f);
  if (a) return Number(a[1]) <= 90;
  const b = FUTURO.exec(f);
  return b ? Number(b[1]) <= 60 : false;
}

export function rotuloFinalidade(f) {
  if (f === 'cobranca_manual') return 'Cobrança manual';
  if (f === 'vencimento_hoje') return 'No dia do vencimento';
  if (f === 'pagamento_confirmado') return 'Pagamento confirmado';
  const dias = (n) => `${n} ${n === 1 ? 'dia' : 'dias'}`;
  const b = FUTURO.exec(f);
  if (b) return `${dias(Number(b[1]))} antes do vencimento`;
  const a = ATRASO.exec(f);
  return a ? `${dias(Number(a[1]))} após o vencimento` : f;
}

// ---------- padrões do sistema (ficam no código: nunca desatualizam nem precisam de semente) ----------
const FUTURO_TXT = 'Olá, {nome}! A {empresa} lembra que {servico} vence em {dias_restantes} dias ({data}). Valor: {valor}. Pague por aqui: {link_pagamento}';
const ATRASO_TXT = 'Olá, {nome}! {servico} na {empresa} venceu em {data} e segue em aberto ({valor}). Regularize por aqui: {link_pagamento}';
const PADROES = {
  cobranca_manual: 'Olá, {nome}! Aqui é da {empresa}. Segue a cobrança de {servico}: {valor}, com vencimento em {data}. Para pagar, acesse: {link_pagamento}',
  dias_futuro_7: FUTURO_TXT,
  dias_futuro_5: FUTURO_TXT,
  dias_futuro_3: FUTURO_TXT,
  dias_futuro_2: FUTURO_TXT,
  dias_futuro_1: 'Olá, {nome}! A {empresa} lembra que {servico} vence amanhã ({data}). Valor: {valor}. Pague por aqui: {link_pagamento}',
  vencimento_hoje: 'Olá, {nome}! Hoje vence {servico} na {empresa}: {valor}. Pague por aqui e evite atraso: {link_pagamento}',
  dias_atraso_1: 'Olá, {nome}! {servico} na {empresa} venceu ontem ({data}) e segue em aberto ({valor}). Pague por aqui: {link_pagamento}',
  dias_atraso_2: ATRASO_TXT,
  dias_atraso_3: ATRASO_TXT,
  dias_atraso_5: ATRASO_TXT,
  dias_atraso_7: ATRASO_TXT,
  pagamento_confirmado: 'Olá, {nome}! A {empresa} confirmou o pagamento de {servico} ({valor}). Obrigado! Próximo vencimento: {data}.',
};
export const listaPadroes = () => Object.entries(PADROES).map(([finalidade, conteudo]) => ({ finalidade, rotulo: rotuloFinalidade(finalidade), conteudo }));

function padraoDe(finalidade) {
  if (PADROES[finalidade]) return PADROES[finalidade];
  if (FUTURO.test(finalidade)) return FUTURO_TXT;
  if (ATRASO.test(finalidade)) return ATRASO_TXT;
  return PADROES.cobranca_manual;
}

// Controle (exceto tab, quebra de linha e retorno) ou DEL. Sem regex: caractere de controle em regex dá erro de lint.
const controle = (c) => { const n = c.charCodeAt(0); return (n < 32 && n !== 9 && n !== 10 && n !== 13) || n === 127; };

// ---------- validação ----------
// Devolve { piorCaso } ou { erro }. Variáveis valem o tamanho MÁXIMO delas: se cabe assim, cabe sempre.
export function validarConteudo(conteudo, { comImagem }) {
  if (typeof conteudo !== 'string' || conteudo.trim().length === 0) return { erro: 'O texto do modelo não pode ficar vazio.' };
  if ([...conteudo].some(controle)) return { erro: 'O texto tem algum caractere de controle inválido.' };
  if (/[<>]/.test(conteudo)) return { erro: 'Não use HTML ou os símbolos < e > no texto.' };
  const usadas = new Set();
  let pior = 0;
  for (const m of conteudo.matchAll(/\{([^{}]*)\}/g)) {
    if (!VARIAVEIS.includes(m[1])) return { erro: `Variável desconhecida: {${m[1]}}. Use só: ${VARIAVEIS.map((v) => `{${v}}`).join(', ')}.` };
    usadas.add(m[1]);
    pior += MAXIMO[m[1]];
  }
  const resto = conteudo.replace(/\{([^{}]*)\}/g, '');
  if (/[{}]/.test(resto)) return { erro: 'Há uma chave { ou } solta. As variáveis têm a forma {nome}.' };
  pior += resto.length;
  if (!usadas.has('empresa')) return { erro: 'Inclua {empresa} no texto: o cliente precisa saber quem está cobrando.' };
  const limite = comImagem ? LIMITE_COM_IMAGEM : LIMITE_SEM_IMAGEM;
  if (pior > limite) return { erro: `No pior caso (variáveis no tamanho máximo) o texto passa de ${limite} caracteres${comImagem ? ' (limite da legenda com imagem)' : ''}. Encurte o texto.` };
  return { piorCaso: pior };
}

// ---------- renderização ----------
const limpar = (v) => [...String(v ?? '').replace(/[\r\n\t]+/g, ' ')].filter((c) => !controle(c)).join('');
function formatarData(iso, formato) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) return '';
  if (formato === 'AAAA-MM-DD') return iso;
  return formato === 'DD-MM-AAAA' ? `${m[3]}-${m[2]}-${m[1]}` : `${m[3]}/${m[2]}/${m[1]}`;
}
function formatarValor(centavos) {
  if (!Number.isSafeInteger(centavos) || centavos < 0) return '';
  const reais = String(Math.floor(centavos / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${reais},${String(centavos % 100).padStart(2, '0')}`;
}

// Uma passada só: o que entra no lugar de {nome} NÃO é analisado de novo (ninguém injeta {link_pagamento} pelo nome).
export function renderizar(conteudo, dados, { formatoData = 'DD/MM/AAAA' } = {}) {
  const valores = {
    nome: dados.nome, servico: dados.servico, plano: dados.plano, data: formatarData(dados.data, formatoData), valor: formatarValor(dados.valorCentavos),
    dias_restantes: Number.isInteger(dados.diasRestantes) ? String(dados.diasRestantes) : '', link_pagamento: dados.link, empresa: dados.empresa,
  };
  return conteudo.replace(/\{([a-z_]+)\}/g, (inteiro, nome) => (VARIAVEIS.includes(nome) ? limpar(valores[nome]) : inteiro));
}

export const DADOS_FICTICIOS = Object.freeze({
  nome: 'Maria Silva', servico: 'Yoga', plano: 'Plano Mensal', data: '2026-12-10', valorCentavos: 10000, diasRestantes: 3,
  link: 'https://exemplo.com.br/p/abc123', empresa: 'Sua Empresa',
});

// ---------- resolução: plano + finalidade → finalidade da conta → padrão do sistema ----------
const porPlano = new WeakMap();
export function resolverTemplate(db, dono, finalidade, produtoId = null) {
  if (!porPlano.has(db)) {
    porPlano.set(db, {
      doPlano: db.prepare('SELECT id, versao, conteudo, com_imagem FROM templates_mensagem WHERE owner_id = ? AND finalidade = ? AND produto_id = ? AND ativo = 1'),
      geral: db.prepare('SELECT id, versao, conteudo, com_imagem FROM templates_mensagem WHERE owner_id = ? AND finalidade = ? AND produto_id IS NULL AND ativo = 1'),
    });
  }
  const q = porPlano.get(db);
  const achado = (origem, l) => ({ origem, id: l.id, versao: l.versao, conteudo: l.conteudo, comImagem: l.com_imagem === 1 });
  if (produtoId !== null && produtoId !== undefined) {
    const p = q.doPlano.get(dono, finalidade, produtoId);
    if (p) return achado('PLANO', p);
  }
  const g = q.geral.get(dono, finalidade);
  if (g) return achado('CONTA', g);
  return { origem: 'PADRAO', id: null, versao: null, conteudo: padraoDe(finalidade), comImagem: false };
}
