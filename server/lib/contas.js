// Ciclo de vida das contas (plataforma.db). Só toca o banco da plataforma: nenhum dado de comprador entra aqui.
// As regras valem DUAS vezes: aqui (mensagem clara) e em triggers no banco (mesmo SQL direto não burla).

export const STATUS = Object.freeze(['ATIVO', 'PENDENTE', 'TEMPORARIO', 'DESATIVADO']);

// De onde para onde se pode ir. Espelha o trigger `contas_transicao` (um teste compara os dois nas 16 combinações).
export const TRANSICOES = Object.freeze({
  PENDENTE: Object.freeze(['ATIVO', 'TEMPORARIO', 'DESATIVADO']),
  ATIVO: Object.freeze(['DESATIVADO']),
  TEMPORARIO: Object.freeze(['ATIVO', 'DESATIVADO']),
  DESATIVADO: Object.freeze(['ATIVO', 'TEMPORARIO']),
});

export class ErroConta extends Error {
  constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
}

const DIA_MS = 86_400_000;
export const TEMPORARIO_MAX_DIAS = 365;

function validarMotivo(motivo) {
  if (typeof motivo !== 'string') throw new ErroConta('Informe o motivo da alteração (3 a 160 caracteres).');
  const m = motivo.trim();
  if (m.length < 3 || m.length > 160 || [...m].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) {
    throw new ErroConta('Informe o motivo da alteração (3 a 160 caracteres, sem caracteres de controle).');
  }
  return m;
}

function validarFim(ate, agora) {
  if (typeof ate !== 'string' || ate.length > 40 || Number.isNaN(Date.parse(ate))) throw new ErroConta('Informe a data de fim do acesso temporário.');
  const fim = new Date(ate);
  if (fim <= agora) throw new ErroConta('A data de fim precisa ser futura.');
  if (fim - agora > TEMPORARIO_MAX_DIAS * DIA_MS) throw new ErroConta(`O acesso temporário pode durar no máximo 1 ano (${TEMPORARIO_MAX_DIAS} dias).`);
  return fim.toISOString();
}

function auditar(plataforma, { agora, ator, acao, contaId, detalhe }) {
  plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)')
    .run(agora.toISOString(), ator, acao, contaId, String(detalhe).slice(0, 200));
}

// Muda a situação de UMA conta. Compare-and-swap no status lido: se outro processo mudou no meio, 409.
export function alterarStatus(plataforma, { contaId, para, motivo, ate, ator = 'super_adm', agora = new Date() }) {
  if (typeof para !== 'string' || !STATUS.includes(para)) throw new ErroConta('Situação inválida.');
  const texto = validarMotivo(motivo);
  const conta = plataforma.prepare('SELECT status, uso_proprio FROM contas WHERE id = ?').get(contaId);
  if (!conta) throw new ErroConta('Conta não encontrada.', 404);
  if (conta.uso_proprio === 1) throw new ErroConta('A conta de uso próprio é sempre ATIVA e não pode ser alterada.', 409);
  if (conta.status === para) throw new ErroConta(`A conta já está ${para}.`);
  if (!TRANSICOES[conta.status].includes(para)) throw new ErroConta(`A mudança ${conta.status} → ${para} não é permitida.`);
  if (para !== 'TEMPORARIO' && ate !== undefined && ate !== null) throw new ErroConta('Só o acesso TEMPORARIO tem data de fim.');
  const fim = para === 'TEMPORARIO' ? validarFim(ate, agora) : null;

  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const r = plataforma.prepare('UPDATE contas SET status = ?, temporario_ate = ?, status_alterado_em = ? WHERE id = ? AND status = ?')
      .run(para, fim, agora.toISOString(), contaId, conta.status);
    if (Number(r.changes) !== 1) throw new ErroConta('A conta foi alterada por outra operação. Recarregue e tente de novo.', 409);
    auditar(plataforma, { agora, ator, acao: 'status_alterado', contaId, detalhe: `${conta.status}→${para}: ${texto}` });
    plataforma.exec('COMMIT');
  } catch (e) {
    plataforma.exec('ROLLBACK');
    throw e;
  }
  return { de: conta.status, para };
}

// Acessos temporários que venceram viram DESATIVADO (nada é apagado). Idempotente; devolve quantas mudaram.
export function expirarTemporarias(plataforma, agora = new Date()) {
  const vencidas = plataforma.prepare("SELECT id FROM contas WHERE status = 'TEMPORARIO' AND temporario_ate <= ?").all(agora.toISOString());
  let n = 0;
  for (const { id } of vencidas) {
    plataforma.exec('BEGIN IMMEDIATE');
    try {
      const r = plataforma.prepare("UPDATE contas SET status = 'DESATIVADO', temporario_ate = NULL, status_alterado_em = ? WHERE id = ? AND status = 'TEMPORARIO' AND temporario_ate <= ?")
        .run(agora.toISOString(), id, agora.toISOString());
      if (Number(r.changes) === 1) { auditar(plataforma, { agora, ator: 'sistema', acao: 'temporario_expirou', contaId: id, detalhe: 'TEMPORARIO→DESATIVADO' }); n += 1; }
      plataforma.exec('COMMIT');
    } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
  }
  return n;
}

// O que o Super ADM enxerga de cada conta: metadados da assinatura + NÚMEROS e BOOLEANOS. Lista fechada de campos.
export function listarContas(plataforma) {
  return plataforma.prepare(
    `SELECT c.id, c.nome, c.status, c.origem, c.uso_proprio, c.temporario_ate, c.criada_em,
            c.plano_nome, c.valor_centavos, c.duracao_dias, c.vence_em, c.contato_whatsapp, c.contato_email,
            COALESCE(u.clientes_em_uso, 0) AS clientes_em_uso, u.limite,
            COALESCE(s.whatsapp_conectado, 0) AS whatsapp_conectado, COALESCE(s.pagamento_configurado, 0) AS pagamento_configurado
       FROM contas c LEFT JOIN uso_conta u ON u.conta_id = c.id LEFT JOIN status_servicos s ON s.conta_id = c.id
      ORDER BY c.id`
  ).all().map((c) => ({
    id: c.id, nome: c.nome, status: c.status, origem: c.origem, usoProprio: c.uso_proprio === 1,
    temporarioAte: c.temporario_ate, criadaEm: c.criada_em, clientesEmUso: c.clientes_em_uso, limite: c.limite,
    planoNome: c.plano_nome, valorCentavos: c.valor_centavos, duracaoDias: c.duracao_dias, venceEm: c.vence_em, contatoWhatsapp: c.contato_whatsapp, contatoEmail: c.contato_email,
    whatsappConectado: c.whatsapp_conectado === 1, pagamentoConfigurado: c.pagamento_configurado === 1,
  }));
}

// ---------- assinatura comercial (T19): plano, valor, validade, limite e contato comercial ----------
// Mexe só em dados do CONTRATO. Cada mudança exige motivo e fica na auditoria (sem copiar contato pessoal para o histórico).
export const CAMPOS_ASSINATURA = Object.freeze(['limite', 'vencimento', 'valorCentavos', 'duracaoDias', 'planoNome', 'contatoWhatsapp', 'contatoEmail']);
const semControle = (t) => ![...t].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const inteiro = (v, a, b) => Number.isSafeInteger(v) && v >= a && v <= b;
function dataReal(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t ?? '');
  if (!m) return false;
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const x = new Date(Date.UTC(a, mes - 1, d));
  return a >= 2020 && a <= 2100 && x.getUTCFullYear() === a && x.getUTCMonth() === mes - 1 && x.getUTCDate() === d;
}

// Converte e valida UM campo. Devolve { coluna, valor } ou lança ErroConta. null limpa o campo.
function lerCampo(campo, v) {
  if (v === null) return { limpar: true };
  switch (campo) {
    case 'limite': if (!inteiro(v, 0, 1_000_000)) throw new ErroConta('O limite de clientes deve ser um número inteiro de 0 a 1.000.000 (ou vazio para sem limite).'); return { valor: v };
    case 'vencimento': if (!dataReal(v)) throw new ErroConta('Informe o vencimento como AAAA-MM-DD (entre 2020 e 2100).'); return { valor: v };
    case 'valorCentavos': if (!inteiro(v, 0, 99_999_999)) throw new ErroConta('O valor deve ser um inteiro em centavos, de 0 a 999.999,99.'); return { valor: v };
    case 'duracaoDias': if (!inteiro(v, 1, 3650)) throw new ErroConta('A duração deve ser de 1 a 3650 dias.'); return { valor: v };
    case 'planoNome': if (typeof v !== 'string' || v.trim().length < 1 || v.trim().length > 60 || !semControle(v)) throw new ErroConta('O nome do plano deve ter de 1 a 60 caracteres.'); return { valor: v.trim() };
    case 'contatoWhatsapp': {
      const limpo = typeof v === 'string' ? v.trim() : '';
      const digitos = limpo.replace(/\D/g, '');
      if (!/^\+?[\d\s().-]+$/.test(limpo) || digitos.length < 8 || digitos.length > 15) throw new ErroConta('Informe um WhatsApp de contato válido (8 a 15 dígitos).');
      return { valor: `${limpo.startsWith('+') ? '+' : ''}${digitos}` };
    }
    default: {
      const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
      if (e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new ErroConta('Informe um e-mail de contato válido.');
      return { valor: e };
    }
  }
}

const COLUNA = { vencimento: 'vence_em', valorCentavos: 'valor_centavos', duracaoDias: 'duracao_dias', planoNome: 'plano_nome', contatoWhatsapp: 'contato_whatsapp', contatoEmail: 'contato_email' };
const ROTULO = { limite: 'limite', vencimento: 'vencimento', valorCentavos: 'valor', duracaoDias: 'duração', planoNome: 'plano', contatoWhatsapp: 'contato (WhatsApp)', contatoEmail: 'contato (e-mail)' };
const PESSOAIS = new Set(['contatoWhatsapp', 'contatoEmail']);

// campos: { limite?, vencimento?, valorCentavos?, duracaoDias?, planoNome?, contatoWhatsapp?, contatoEmail? } (null limpa).
// Devolve { alterados: [nomes] }. Nada muda se nada mudou (erro 400) ou se qualquer campo for inválido.
export function alterarAssinatura(plataforma, { contaId, campos, motivo, ator = 'super_adm', agora = new Date() }) {
  const texto = validarMotivo(motivo);
  if (campos === null || typeof campos !== 'object' || Array.isArray(campos)) throw new ErroConta('Informe o que alterar.');
  const nomes = Object.keys(campos);
  const desconhecido = nomes.find((n) => !CAMPOS_ASSINATURA.includes(n));
  if (desconhecido) throw new ErroConta(`Campo não editável: ${desconhecido}.`);
  if (nomes.length === 0) throw new ErroConta('Informe o que alterar.');
  const novos = Object.fromEntries(nomes.map((n) => [n, lerCampo(n, campos[n])]));

  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const conta = plataforma.prepare('SELECT id, plano_nome, valor_centavos, duracao_dias, vence_em, contato_whatsapp, contato_email FROM contas WHERE id = ?').get(contaId);
    if (!conta) throw new ErroConta('Conta não encontrada.', 404);
    plataforma.prepare('INSERT OR IGNORE INTO uso_conta (conta_id, clientes_em_uso, atualizado_em) VALUES (?, 0, ?)').run(contaId, agora.toISOString());
    const uso = plataforma.prepare('SELECT limite FROM uso_conta WHERE conta_id = ?').get(contaId);
    const atual = { limite: uso.limite, vencimento: conta.vence_em, valorCentavos: conta.valor_centavos, duracaoDias: conta.duracao_dias, planoNome: conta.plano_nome, contatoWhatsapp: conta.contato_whatsapp, contatoEmail: conta.contato_email };
    const partes = [];
    const alterados = [];
    for (const n of nomes) {
      const novo = novos[n].limpar ? null : novos[n].valor;
      if (novo === atual[n]) continue;
      if (n === 'limite') plataforma.prepare('UPDATE uso_conta SET limite = ?, atualizado_em = ? WHERE conta_id = ?').run(novo, agora.toISOString(), contaId);
      else plataforma.prepare(`UPDATE contas SET ${COLUNA[n]} = ? WHERE id = ?`).run(novo, contaId);
      alterados.push(n);
      partes.push(PESSOAIS.has(n) ? `${ROTULO[n]} alterado` : `${ROTULO[n]} ${atual[n] ?? '—'}→${novo ?? '—'}`);
    }
    if (alterados.length === 0) throw new ErroConta('Nada mudou: os valores informados já são os atuais.');
    auditar(plataforma, { agora, ator, acao: 'assinatura_alterada', contaId, detalhe: `${partes.join(', ')}: ${texto}` });
    plataforma.exec('COMMIT');
    return { alterados };
  } catch (e) {
    plataforma.exec('ROLLBACK');
    throw e;
  }
}

// Histórico de ações sobre UMA conta (só o que a auditoria guarda: sem dado de cliente final). Mais recente primeiro.
export function historicoDaConta(plataforma, contaId, limite = 100) {
  return plataforma.prepare('SELECT em, ator, acao, detalhe FROM audit_log WHERE conta_id = ? ORDER BY id DESC LIMIT ?').all(contaId, limite).map((l) => ({ ...l }));
}

// Usado pela ativação manual: valida um campo da assinatura com as mesmas regras da edição.
export const validarCampoAssinatura = lerCampo;
