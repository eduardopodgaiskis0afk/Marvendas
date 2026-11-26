import crypto from 'node:crypto';
import { ErroConta, alterarStatus, validarCampoAssinatura } from './contas.js';
import { mensagemConvite } from './email.js';

// Ativação manual (venda direta), faturamento manual e troca de e-mail (T20). Só toca o plataforma.db: nenhum dado de cliente
// final. O Super ADM nunca vê nem define a senha do comprador: ele cria um CONVITE (token aleatório de 256 bits, guardado só como
// hash) e o comprador escolhe a própria senha pelo link. Tudo é idempotente por CHAVE e auditado.
export const CONVITE_VALIDADE_DIAS = 7;
const DIA_MS = 86_400_000;
const FORMATO_CHAVE = /^[A-Za-z0-9._:-]{8,64}$/;
const EMAIL = /^[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']+$/;

export const hashDoToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const novoToken = () => crypto.randomBytes(32).toString('base64url');
const hashDoPayload = (obj) => crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const hojeSP = (agora) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
const somarDias = (data, dias) => { const [a, m, d] = data.split('-').map(Number); return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10); };
const semControle = (t) => ![...t].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

function auditar(plataforma, { agora, ator = 'super_adm', acao, contaId = null, detalhe }) {
  plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)').run(agora.toISOString(), ator, acao, contaId, String(detalhe).slice(0, 200));
}
function lerMotivo(m) {
  if (typeof m !== 'string' || m.trim().length < 3 || m.trim().length > 160 || !semControle(m)) throw new ErroConta('Informe o motivo (3 a 160 caracteres, sem caracteres de controle).');
  return m.trim();
}
function lerChave(c) {
  if (typeof c !== 'string' || !FORMATO_CHAVE.test(c)) throw new ErroConta('Informe a chave de idempotência (8 a 64 caracteres: letras, números e . _ : -).');
  return c;
}
function lerEmail(e, rotulo = 'e-mail') {
  const v = typeof e === 'string' ? e.trim().toLowerCase() : '';
  if (v.length > 254 || !EMAIL.test(v)) throw new ErroConta(`Informe um ${rotulo} válido.`);
  return v;
}
const lerDataPagamento = (d) => validarCampoAssinatura('vencimento', d).valor;

// ---------- convites ----------
// `adiarToken`: o Super ADM NUNCA conhece o token. Ele só pede o envio; o worker gera o token real e manda direto ao comprador.
export function criarConvite(plataforma, { chave, nome, email, plano = {}, pagamento = null, motivo, agora = new Date(), validadeDias = CONVITE_VALIDADE_DIAS, adiarToken = false }) {
  lerChave(chave);
  const texto = lerMotivo(motivo);
  if (typeof nome !== 'string' || nome.trim().length < 1 || nome.trim().length > 100 || !semControle(nome)) throw new ErroConta('Informe o nome do comprador (até 100 caracteres).');
  const mail = lerEmail(email);
  const dados = { planoNome: null, valorCentavos: null, duracaoDias: null, vencimento: null, limite: null };
  for (const [k, v] of Object.entries(plano ?? {})) {
    if (!(k in dados)) throw new ErroConta(`Campo do plano não aceito: ${k}.`);
    if (v !== null && v !== undefined) dados[k] = validarCampoAssinatura(k, v).valor;
  }
  let pag = null;
  if (pagamento) {
    if (typeof pagamento !== 'object' || Array.isArray(pagamento)) throw new ErroConta('Pagamento inválido.');
    const v = validarCampoAssinatura('valorCentavos', pagamento.valorCentavos).valor;
    pag = { valorCentavos: v, referenciaDias: pagamento.referenciaDias == null ? null : validarCampoAssinatura('duracaoDias', pagamento.referenciaDias).valor, recebidoEm: lerDataPagamento(pagamento.recebidoEm ?? hojeSP(agora)) };
  }
  const payloadHash = hashDoPayload({ nome: nome.trim(), mail, dados, pag });

  const existente = plataforma.prepare('SELECT id, payload_hash, estado FROM convites_ativacao WHERE chave = ?').get(chave);
  if (existente) {
    if (existente.payload_hash !== payloadHash) throw new ErroConta('Esta chave de idempotência já foi usada com outros dados.', 409);
    return { id: existente.id, repetido: true, token: null, estado: existente.estado };
  }
  if (plataforma.prepare("SELECT 1 FROM convites_ativacao WHERE lower(email) = ? AND estado = 'PENDENTE'").get(mail)) throw new ErroConta('Já existe um convite pendente para este e-mail. Reenvie ou cancele o anterior.', 409);

  const token = adiarToken ? null : novoToken();
  const tokenHash = hashDoToken(token ?? novoToken()); // adiado: hash de um valor que ninguém conhece (o real nasce no envio)
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const t = agora.toISOString();
    const id = Number(plataforma.prepare(
      `INSERT INTO convites_ativacao (chave, payload_hash, nome, email, plano_nome, valor_centavos, duracao_dias, vence_em, limite, token_hash, estado, criado_em, expira_em, envio_pendente)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?, ?, ?)`
    ).run(chave, payloadHash, nome.trim(), mail, dados.planoNome, dados.valorCentavos, dados.duracaoDias, dados.vencimento, dados.limite, tokenHash, t, new Date(agora.getTime() + validadeDias * DIA_MS).toISOString(), adiarToken ? 1 : 0).lastInsertRowid);
    if (pag) {
      plataforma.prepare('INSERT INTO pagamentos_manuais (chave, payload_hash, convite_id, valor_centavos, referencia_dias, recebido_em, motivo, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(`conv-${chave}`.slice(0, 64), hashDoPayload(pag), id, pag.valorCentavos, pag.referenciaDias, pag.recebidoEm, texto, t);
    }
    auditar(plataforma, { agora, acao: 'convite_criado', detalhe: `convite ${id}${dados.planoNome ? ` (${dados.planoNome})` : ''}${pag ? ', com pagamento manual' : ''}: ${texto}` });
    plataforma.exec('COMMIT');
    return { id, repetido: false, token, estado: 'PENDENTE' };
  } catch (e) {
    plataforma.exec('ROLLBACK');
    throw e;
  }
}

// Novo token (o anterior deixa de valer) e nova validade. Só convite PENDENTE.
export function reenviarConvite(plataforma, { id, motivo, agora = new Date(), validadeDias = CONVITE_VALIDADE_DIAS, adiarToken = false }) {
  const texto = lerMotivo(motivo);
  const c = plataforma.prepare('SELECT id, estado FROM convites_ativacao WHERE id = ?').get(id);
  if (!c) throw new ErroConta('Convite não encontrado.', 404);
  if (c.estado !== 'PENDENTE') throw new ErroConta(`Este convite está ${c.estado === 'USADO' ? 'usado' : 'cancelado'} e não pode ser reenviado.`, 409);
  const token = adiarToken ? null : novoToken();
  plataforma.prepare("UPDATE convites_ativacao SET token_hash = ?, expira_em = ?, enviado_em = NULL, envio_pendente = ? WHERE id = ? AND estado = 'PENDENTE'").run(hashDoToken(token ?? novoToken()), new Date(agora.getTime() + validadeDias * DIA_MS).toISOString(), adiarToken ? 1 : 0, id);
  auditar(plataforma, { agora, acao: 'convite_reenviado', detalhe: `convite ${id}: ${texto}` });
  return { token };
}

export function cancelarConvite(plataforma, { id, motivo, agora = new Date() }) {
  const texto = lerMotivo(motivo);
  const c = plataforma.prepare('SELECT id, estado FROM convites_ativacao WHERE id = ?').get(id);
  if (!c) throw new ErroConta('Convite não encontrado.', 404);
  if (c.estado !== 'PENDENTE') throw new ErroConta('Só convites pendentes podem ser cancelados.', 409);
  plataforma.prepare("UPDATE convites_ativacao SET estado = 'CANCELADO', token_hash = NULL, envio_pendente = 0 WHERE id = ? AND estado = 'PENDENTE'").run(id);
  auditar(plataforma, { agora, acao: 'convite_cancelado', detalhe: `convite ${id}: ${texto}` });
}

// Quem gera o token real e envia é o worker/app (nunca o processo do Super ADM). Idempotente e sem corrida: a reserva é um UPDATE
// condicionado a envio_pendente = 1. Se o e-mail falha, o convite volta a 'pendente de envio' e a próxima rodada tenta de novo.
export async function enviarConvitesPendentes({ plataforma, email, appUrl, agora = new Date(), logger, limite = 20 }) {
  const base = appUrl.replace(/\/+$/, '');
  const linhas = plataforma.prepare("SELECT id, nome, email FROM convites_ativacao WHERE estado = 'PENDENTE' AND envio_pendente = 1 AND expira_em > ? ORDER BY id LIMIT ?").all(agora.toISOString(), limite);
  const r = { enviados: 0, falhas: 0 };
  for (const c of linhas) {
    const token = novoToken();
    const reservou = plataforma.prepare("UPDATE convites_ativacao SET token_hash = ?, envio_pendente = 0 WHERE id = ? AND estado = 'PENDENTE' AND envio_pendente = 1").run(hashDoToken(token), c.id);
    if (Number(reservou.changes) !== 1) continue;
    try {
      await email.enviar({ para: c.email, ...mensagemConvite({ nome: c.nome, link: `${base}/#convite/${token}`, dias: CONVITE_VALIDADE_DIAS }) });
      marcarConviteEnviado(plataforma, c.id, agora);
      r.enviados += 1;
    } catch (e) {
      plataforma.prepare("UPDATE convites_ativacao SET envio_pendente = 1 WHERE id = ? AND estado = 'PENDENTE'").run(c.id);
      logger?.erro('convite_email_falhou', { erro: e });
      r.falhas += 1;
    }
  }
  return r;
}

export function marcarConviteEnviado(plataforma, id, agora = new Date()) {
  plataforma.prepare('UPDATE convites_ativacao SET enviado_em = ? WHERE id = ?').run(agora.toISOString(), id);
}

export function listarConvites(plataforma, agora = new Date()) {
  return plataforma.prepare(
    `SELECT id, nome, email, plano_nome, valor_centavos, duracao_dias, vence_em, limite, estado, criado_em, expira_em, enviado_em, usado_em, conta_id
       FROM convites_ativacao ORDER BY id DESC`
  ).all().map((c) => ({
    id: c.id, nome: c.nome, email: c.email, planoNome: c.plano_nome, valorCentavos: c.valor_centavos, duracaoDias: c.duracao_dias, venceEm: c.vence_em, limite: c.limite,
    estado: c.estado === 'PENDENTE' && c.expira_em <= agora.toISOString() ? 'EXPIRADO' : c.estado,
    criadoEm: c.criado_em, expiraEm: c.expira_em, enviadoEm: c.enviado_em, usadoEm: c.usado_em, contaId: c.conta_id,
  }));
}

// ---------- faturamento manual ----------
// Registra um pagamento recebido por fora, de forma idempotente. Efeitos (na mesma transação): estende o vencimento da assinatura
// (a partir do maior entre o vencimento atual e hoje) e, se pedido, reativa uma conta desativada.
export function registrarPagamentoManual(plataforma, { contaId, chave, valorCentavos, referenciaDias, recebidoEm, motivo, ativar = false, agora = new Date() }) {
  lerChave(chave);
  const texto = lerMotivo(motivo);
  const valor = validarCampoAssinatura('valorCentavos', valorCentavos).valor;
  const dias = referenciaDias == null ? null : validarCampoAssinatura('duracaoDias', referenciaDias).valor;
  const recebido = lerDataPagamento(recebidoEm ?? hojeSP(agora));
  if (typeof ativar !== 'boolean') throw new ErroConta('Reativar deve ser sim ou não.');
  const payloadHash = hashDoPayload({ contaId, valor, dias, recebido, ativar });

  const repetido = plataforma.prepare('SELECT id, payload_hash, conta_id FROM pagamentos_manuais WHERE chave = ?').get(chave);
  if (repetido) {
    if (repetido.payload_hash !== payloadHash) throw new ErroConta('Esta chave de idempotência já foi usada com outros dados.', 409);
    return { id: repetido.id, repetido: true };
  }
  const conta = plataforma.prepare('SELECT id, status, vence_em, duracao_dias FROM contas WHERE id = ?').get(contaId);
  if (!conta) throw new ErroConta('Conta não encontrada.', 404);

  plataforma.exec('BEGIN IMMEDIATE');
  let id;
  let venceEm = conta.vence_em;
  try {
    id = Number(plataforma.prepare('INSERT INTO pagamentos_manuais (chave, payload_hash, conta_id, valor_centavos, referencia_dias, recebido_em, motivo, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(chave, payloadHash, contaId, valor, dias, recebido, texto, agora.toISOString()).lastInsertRowid);
    const periodo = dias ?? conta.duracao_dias;
    if (periodo) {
      const hoje = hojeSP(agora);
      venceEm = somarDias(conta.vence_em && conta.vence_em > hoje ? conta.vence_em : hoje, periodo);
      plataforma.prepare('UPDATE contas SET vence_em = ? WHERE id = ?').run(venceEm, contaId);
    }
    auditar(plataforma, { agora, acao: 'pagamento_manual', contaId, detalhe: `pagamento ${id}: ${(valor / 100).toFixed(2)}${periodo ? ` por ${periodo} dias, vence ${venceEm}` : ''}: ${texto}` });
    plataforma.exec('COMMIT');
  } catch (e) {
    plataforma.exec('ROLLBACK');
    throw e;
  }
  let reativada = false;
  if (ativar && conta.status === 'DESATIVADO') {
    alterarStatus(plataforma, { contaId, para: 'ATIVO', motivo: `pagamento manual ${id}`, ator: 'super_adm', agora });
    reativada = true;
  }
  return { id, repetido: false, venceEm, reativada };
}

export function listarPagamentos(plataforma, contaId) {
  return plataforma.prepare('SELECT id, valor_centavos, referencia_dias, recebido_em, motivo, criado_em FROM pagamentos_manuais WHERE conta_id = ? ORDER BY id DESC LIMIT 200').all(contaId)
    .map((p) => ({ id: p.id, valorCentavos: p.valor_centavos, referenciaDias: p.referencia_dias, recebidoEm: p.recebido_em, motivo: p.motivo, criadoEm: p.criado_em }));
}

// ---------- troca de e-mail de login (o Super ADM só pede; o app aplica e avisa os dois e-mails) ----------
export const TROCA_EMAIL_CARENCIA_HORAS = 72;
export function solicitarTrocaEmail(plataforma, { contaId, novoEmail, motivo, agora = new Date() }) {
  const texto = lerMotivo(motivo);
  const mail = lerEmail(novoEmail, 'novo e-mail');
  if (!plataforma.prepare('SELECT 1 FROM contas WHERE id = ?').get(contaId)) throw new ErroConta('Conta não encontrada.', 404);
  if (plataforma.prepare("SELECT 1 FROM trocas_email WHERE conta_id = ? AND estado = 'PENDENTE'").get(contaId)) throw new ErroConta('Já existe uma troca de e-mail em andamento para esta conta.', 409);
  const aplicarApos = new Date(agora.getTime() + TROCA_EMAIL_CARENCIA_HORAS * 3_600_000).toISOString();
  const id = Number(plataforma.prepare('INSERT INTO trocas_email (conta_id, novo_email, motivo, criada_em, aplicar_apos) VALUES (?, ?, ?, ?, ?)').run(contaId, mail, texto, agora.toISOString(), aplicarApos).lastInsertRowid);
  auditar(plataforma, { agora, acao: 'troca_email_solicitada', contaId, detalhe: `troca ${id}: ${texto}` }); // o e-mail novo não vai para a auditoria
  return { id, aplicarApos };
}

export function listarTrocasEmail(plataforma, contaId) {
  return plataforma.prepare('SELECT id, estado, criada_em, aplicar_apos, aviso_enviado_em, resolvida_em, falha FROM trocas_email WHERE conta_id = ? ORDER BY id DESC LIMIT 20').all(contaId)
    .map((t) => ({ id: t.id, estado: t.estado, criadaEm: t.criada_em, aplicarApos: t.aplicar_apos, avisoEnviadoEm: t.aviso_enviado_em, resolvidaEm: t.resolvida_em, falha: t.falha }));
}
