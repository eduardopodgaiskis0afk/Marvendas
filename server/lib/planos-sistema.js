import { ErroConta } from './contas.js';

// Planos do SISTEMA (T15): o Super ADM cria e edita; a vitrine pública mostra só os ATIVOS marcados para a vitrine. Só
// plataforma.db, sem dado de comprador. Edição com compare-and-swap pela versão e auditoria (sem copiar texto livre longo).
const semControle = (t) => ![...t].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const inteiro = (v, a, b) => Number.isSafeInteger(v) && v >= a && v <= b;
export const CAMPOS_PLANO = Object.freeze(['nome', 'descricao', 'precoCentavos', 'duracaoQtd', 'duracaoUnidade', 'limiteClientes', 'funcionalidades', 'ativo', 'vitrine', 'ordem', 'rotuloCobranca', 'textoBotao', 'mensagemAdicional']);
// No máximo 4 planos cadastrados (os excluídos não contam): é o que cabe na vitrine.
export const MAX_PLANOS = 4;
// Textos opcionais exibidos na vitrine: campo → [tamanho máximo, mensagem de erro]. Vazio = null (não aparece).
const TEXTOS_VITRINE = {
  rotuloCobranca: [20, 'A identificação da cobrança (como /mês) pode ter até 20 caracteres.'],
  textoBotao: [40, 'O texto do botão pode ter até 40 caracteres.'],
  mensagemAdicional: [200, 'A mensagem adicional pode ter até 200 caracteres.'],
};

// Dias que a duração representa (meses = 30 dias para efeito de contrato; a renovação por calendário é da T22).
export const duracaoEmDias = (qtd, unidade) => (unidade === 'MESES' ? qtd * 30 : qtd);

// Em meses a duração vai até 120 (10 anos); em dias, até 3650. Vale também para o resultado de uma edição parcial.
function conferirDuracao(qtd, unidade) {
  if (unidade === 'MESES' && qtd > 120) throw new ErroConta('Em meses, a duração pode ser de 1 a 120.');
}

// Valida o corpo inteiro (criação) ou só os campos presentes (parcial). Devolve os campos já limpos.
export function validarPlano(corpo, { parcial = false } = {}) {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) throw new ErroConta('Envie os dados do plano.');
  const desconhecido = Object.keys(corpo).find((k) => !CAMPOS_PLANO.includes(k) && k !== 'versao' && k !== 'motivo');
  if (desconhecido) throw new ErroConta(`Campo não aceito: ${desconhecido}.`);
  const obrigatorios = ['nome', 'precoCentavos', 'duracaoQtd', 'duracaoUnidade'];
  if (!parcial) for (const k of obrigatorios) if (corpo[k] === undefined) throw new ErroConta(`Informe ${{ nome: 'o nome', precoCentavos: 'o preço', duracaoQtd: 'a duração', duracaoUnidade: 'a unidade da duração (dias ou meses)' }[k]}.`);
  const c = {};
  if (corpo.nome !== undefined) {
    if (typeof corpo.nome !== 'string' || corpo.nome.trim().length < 2 || corpo.nome.trim().length > 60 || !semControle(corpo.nome)) throw new ErroConta('O nome do plano deve ter de 2 a 60 caracteres.');
    c.nome = corpo.nome.trim();
  }
  if (corpo.descricao !== undefined) {
    if (corpo.descricao !== null && (typeof corpo.descricao !== 'string' || corpo.descricao.trim().length > 200 || !semControle(corpo.descricao))) throw new ErroConta('A descrição pode ter até 200 caracteres.');
    c.descricao = corpo.descricao === null || corpo.descricao.trim() === '' ? null : corpo.descricao.trim();
  }
  if (corpo.precoCentavos !== undefined) {
    if (!inteiro(corpo.precoCentavos, 0, 99_999_999)) throw new ErroConta('O preço deve ser um inteiro em centavos, de 0 a 999.999,99.');
    c.precoCentavos = corpo.precoCentavos;
  }
  if (corpo.duracaoUnidade !== undefined) {
    if (!['DIAS', 'MESES'].includes(corpo.duracaoUnidade)) throw new ErroConta('A unidade da duração deve ser DIAS ou MESES.');
    c.duracaoUnidade = corpo.duracaoUnidade;
  }
  if (corpo.duracaoQtd !== undefined) {
    if (!inteiro(corpo.duracaoQtd, 1, 3650)) throw new ErroConta('A duração deve ser de 1 a 3650 (dias) ou 1 a 120 (meses).');
    c.duracaoQtd = corpo.duracaoQtd;
  }
  if (corpo.limiteClientes !== undefined) {
    if (corpo.limiteClientes !== null && !inteiro(corpo.limiteClientes, 0, 1_000_000)) throw new ErroConta('O limite de clientes deve ser um inteiro de 0 a 1.000.000 (ou vazio para sem limite).');
    c.limiteClientes = corpo.limiteClientes;
  }
  if (corpo.funcionalidades !== undefined) {
    const f = corpo.funcionalidades;
    if (!Array.isArray(f) || f.length > 8 || !f.every((x) => typeof x === 'string' && x.trim().length >= 1 && x.trim().length <= 80 && semControle(x))) throw new ErroConta('Funcionalidades: até 8 itens de 1 a 80 caracteres.');
    c.funcionalidades = f.map((x) => x.trim());
  }
  for (const [k, [max, msg]] of Object.entries(TEXTOS_VITRINE)) {
    if (corpo[k] === undefined) continue;
    if (corpo[k] !== null && (typeof corpo[k] !== 'string' || corpo[k].trim().length > max || !semControle(corpo[k]))) throw new ErroConta(msg);
    c[k] = corpo[k] === null || corpo[k].trim() === '' ? null : corpo[k].trim();
  }
  if (c.duracaoQtd !== undefined && c.duracaoUnidade !== undefined) conferirDuracao(c.duracaoQtd, c.duracaoUnidade);
  for (const k of ['ativo', 'vitrine']) if (corpo[k] !== undefined) { if (typeof corpo[k] !== 'boolean') throw new ErroConta(`${k === 'ativo' ? 'Ativo' : 'Vitrine'} deve ser sim ou não.`); c[k] = corpo[k]; }
  if (corpo.ordem !== undefined) { if (!inteiro(corpo.ordem, 0, 999)) throw new ErroConta('A ordem deve ser de 0 a 999.'); c.ordem = corpo.ordem; }
  return c;
}

const paraApi = (p) => ({
  id: p.id, nome: p.nome, descricao: p.descricao, precoCentavos: p.preco_centavos, duracaoQtd: p.duracao_qtd, duracaoUnidade: p.duracao_unidade,
  duracaoDias: duracaoEmDias(p.duracao_qtd, p.duracao_unidade), limiteClientes: p.limite_clientes, funcionalidades: JSON.parse(p.funcionalidades),
  ativo: p.ativo === 1, vitrine: p.vitrine === 1, ordem: p.ordem, versao: p.versao,
  rotuloCobranca: p.rotulo_cobranca, textoBotao: p.texto_botao, mensagemAdicional: p.mensagem_adicional,
});

function auditar(plataforma, agora, acao, detalhe) {
  plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, NULL, ?)').run(agora.toISOString(), 'super_adm', acao, String(detalhe).slice(0, 200));
}
const unico = (e) => e?.errcode === 2067 || /UNIQUE/i.test(String(e?.message));

export const listarPlanos = (plataforma) => plataforma.prepare('SELECT * FROM planos_sistema WHERE excluido_em IS NULL ORDER BY ordem, id').all().map(paraApi);

export function criarPlano(plataforma, corpo, agora = new Date()) {
  const c = validarPlano(corpo);
  const t = agora.toISOString();
  plataforma.exec('BEGIN IMMEDIATE'); // a contagem e a inserção juntas: duas abas não passam do limite
  try {
    if (plataforma.prepare('SELECT COUNT(*) AS n FROM planos_sistema WHERE excluido_em IS NULL').get().n >= MAX_PLANOS) throw new ErroConta(`O limite é de ${MAX_PLANOS} planos. Exclua um plano para criar outro.`, 409);
    const id = Number(plataforma.prepare(
      `INSERT INTO planos_sistema (nome, descricao, preco_centavos, duracao_qtd, duracao_unidade, limite_clientes, funcionalidades, ativo, vitrine, ordem, rotulo_cobranca, texto_botao, mensagem_adicional, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(c.nome, c.descricao ?? null, c.precoCentavos, c.duracaoQtd, c.duracaoUnidade, c.limiteClientes ?? null, JSON.stringify(c.funcionalidades ?? []), c.ativo === false ? 0 : 1, c.vitrine === false ? 0 : 1, c.ordem ?? 0, c.rotuloCobranca ?? null, c.textoBotao ?? null, c.mensagemAdicional ?? null, t, t).lastInsertRowid);
    plataforma.exec('COMMIT');
    auditar(plataforma, agora, 'plano_criado', `plano ${id}: ${c.nome}`);
    return paraApi(plataforma.prepare('SELECT * FROM planos_sistema WHERE id = ?').get(id));
  } catch (e) {
    if (plataforma.isTransaction) plataforma.exec('ROLLBACK');
    if (unico(e)) throw new ErroConta('Já existe um plano com este nome.', 409);
    throw e;
  }
}

// Edição parcial com compare-and-swap: precisa da `versao` que a tela está vendo; se outra pessoa mexeu antes, 409 com o estado atual.
export function editarPlano(plataforma, id, corpo, agora = new Date()) {
  const c = validarPlano(corpo, { parcial: true });
  if (!Number.isSafeInteger(corpo.versao) || corpo.versao < 1) throw new ErroConta('Informe a versão do plano que você está vendo.');
  const nomes = Object.keys(c);
  if (nomes.length === 0) throw new ErroConta('Informe o que alterar.');
  const atual = plataforma.prepare('SELECT * FROM planos_sistema WHERE id = ? AND excluido_em IS NULL').get(id);
  if (!atual) throw new ErroConta('Plano não encontrado.', 404);
  if (atual.versao !== corpo.versao) { const e = new ErroConta('Este plano foi alterado por outra pessoa. Os dados foram atualizados.', 409); e.atual = paraApi(atual); throw e; }
  conferirDuracao(c.duracaoQtd ?? atual.duracao_qtd, c.duracaoUnidade ?? atual.duracao_unidade); // combina o que mudou com o que já existe
  const COLUNA = { nome: 'nome', descricao: 'descricao', precoCentavos: 'preco_centavos', duracaoQtd: 'duracao_qtd', duracaoUnidade: 'duracao_unidade', limiteClientes: 'limite_clientes', funcionalidades: 'funcionalidades', ativo: 'ativo', vitrine: 'vitrine', ordem: 'ordem', rotuloCobranca: 'rotulo_cobranca', textoBotao: 'texto_botao', mensagemAdicional: 'mensagem_adicional' };
  const valor = (k) => (k === 'funcionalidades' ? JSON.stringify(c[k]) : typeof c[k] === 'boolean' ? (c[k] ? 1 : 0) : c[k]);
  try {
    const r = plataforma.prepare(`UPDATE planos_sistema SET ${nomes.map((k) => `${COLUNA[k]} = ?`).join(', ')}, versao = versao + 1, atualizado_em = ? WHERE id = ? AND versao = ?`)
      .run(...nomes.map(valor), agora.toISOString(), id, corpo.versao);
    if (Number(r.changes) !== 1) throw new ErroConta('Este plano foi alterado por outra pessoa. Tente de novo.', 409);
  } catch (e) {
    if (unico(e)) throw new ErroConta('Já existe um plano com este nome.', 409);
    throw e;
  }
  auditar(plataforma, agora, 'plano_alterado', `plano ${id}: ${nomes.join(', ')}`);
  return paraApi(plataforma.prepare('SELECT * FROM planos_sistema WHERE id = ?').get(id));
}

// Excluir (com a versão que a tela vê): o plano some do painel, da vitrine e do checkout; pedidos antigos continuam apontando
// para ele (histórico). Exclusão lógica: nunca DELETE.
export function excluirPlano(plataforma, id, corpo, agora = new Date()) {
  const versao = corpo?.versao;
  if (!Number.isSafeInteger(versao) || versao < 1) throw new ErroConta('Informe a versão do plano que você está vendo.');
  const atual = plataforma.prepare('SELECT * FROM planos_sistema WHERE id = ? AND excluido_em IS NULL').get(id);
  if (!atual) throw new ErroConta('Plano não encontrado.', 404);
  const t = agora.toISOString();
  const r = plataforma.prepare('UPDATE planos_sistema SET excluido_em = ?, ativo = 0, vitrine = 0, versao = versao + 1, atualizado_em = ? WHERE id = ? AND versao = ? AND excluido_em IS NULL').run(t, t, id, versao);
  if (Number(r.changes) !== 1) { const e = new ErroConta('Este plano foi alterado por outra pessoa. Os dados foram atualizados.', 409); e.atual = paraApi(atual); throw e; }
  auditar(plataforma, agora, 'plano_excluido', `plano ${id}: ${atual.nome}`);
}

// O que o PÚBLICO vê: só ativos marcados para a vitrine, em ordem, com campos fechados (sem versão, sem flags internas).
export function planosDaVitrine(plataforma) {
  return plataforma.prepare('SELECT * FROM planos_sistema WHERE ativo = 1 AND vitrine = 1 AND excluido_em IS NULL ORDER BY ordem, id').all().map((p) => {
    const x = paraApi(p);
    return { id: x.id, nome: x.nome, descricao: x.descricao, precoCentavos: x.precoCentavos, duracaoQtd: x.duracaoQtd, duracaoUnidade: x.duracaoUnidade, duracaoDias: x.duracaoDias, limiteClientes: x.limiteClientes, funcionalidades: x.funcionalidades, rotuloCobranca: x.rotuloCobranca, textoBotao: x.textoBotao, mensagemAdicional: x.mensagemAdicional };
  });
}
