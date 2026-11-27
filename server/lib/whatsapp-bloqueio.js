// O3: bloqueio emergencial do WhatsApp. Duas camadas, ambas no plataforma.db (o Super ADM grava; api-app e worker leem):
//   - BLOQUEIO DE UMA CONTA: zero envios e o worker desconecta o número (logout no provedor);
//   - PAUSA GLOBAL: nenhuma conta envia, ninguém é desconectado (volta assim que a pausa sai).
// A guarda é colada aos PROVEDORES (protegerProvedores): avaliarEnvio consulta antes de tudo e cada enviarTexto confere de novo no
// instante do envio. Nada aqui lê ou guarda conteúdo de mensagem. Tudo que muda o estado vai para o audit_log.
export const GUARDA_PLATAFORMA = Symbol.for('gestor.whatsapp.guardaPlataforma');

export class ErroBloqueio extends Error {
  constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
}

const auditar = (plataforma, { agora, ator, acao, contaId = null, detalhe }) => plataforma
  .prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, ?, ?)')
  .run(agora.toISOString(), ator, acao, contaId, String(detalhe ?? '').slice(0, 200));

function motivoValido(motivo) {
  const m = typeof motivo === 'string' ? motivo.trim() : '';
  if (m.length < 3 || m.length > 200) throw new ErroBloqueio('Informe o motivo (de 3 a 200 caracteres).');
  return m;
}

// { contaBloqueada: { motivo, em } | null, pausaGlobal: { motivo, em } | null }
export function bloqueioDaConta(plataforma, contaId) {
  const b = plataforma.prepare('SELECT motivo, bloqueado_em AS em FROM whatsapp_bloqueios WHERE conta_id = ?').get(contaId) ?? null;
  const p = plataforma.prepare('SELECT motivo, pausada_em AS em FROM whatsapp_pausa_global WHERE id = 1').get() ?? null;
  return { contaBloqueada: b ? { motivo: b.motivo, em: b.em } : null, pausaGlobal: p ? { motivo: p.motivo, em: p.em } : null };
}

// Motivo de bloqueio para a guarda de envio (a conta bloqueada vence a pausa global), ou null.
export function motivoDeBloqueio(plataforma, contaId) {
  const b = bloqueioDaConta(plataforma, contaId);
  return b.contaBloqueada ? 'BLOQUEADO_PLATAFORMA' : b.pausaGlobal ? 'PAUSA_GLOBAL' : null;
}

// Cola a guarda nos provedores: avaliarEnvio a consulta e cada enviarTexto confere de novo (defesa em profundidade).
export function protegerProvedores(provedores, plataforma) {
  const motivo = (dono) => motivoDeBloqueio(plataforma, dono);
  const protegidos = {};
  for (const [id, p] of Object.entries(provedores)) {
    protegidos[id] = { ...p, enviarTexto: async (args) => { const m = motivo(args?.dono); return m ? { ok: false, motivo: m } : p.enviarTexto(args); } };
  }
  Object.defineProperty(protegidos, GUARDA_PLATAFORMA, { value: motivo, enumerable: false });
  return protegidos;
}

// ── Super ADM (api-adm) ───────────────────────────────────────────────────────────────────────────────────────────────────
export function controleWhatsapp(plataforma) {
  const pausa = plataforma.prepare('SELECT motivo, pausada_em AS em FROM whatsapp_pausa_global WHERE id = 1').get() ?? null;
  const bloqueios = plataforma.prepare(`SELECT b.conta_id AS contaId, c.nome, b.motivo, b.bloqueado_em AS bloqueadoEm, b.aplicado_em AS aplicadoEm
    FROM whatsapp_bloqueios b LEFT JOIN contas c ON c.id = b.conta_id ORDER BY b.bloqueado_em DESC`).all();
  return { pausaGlobal: pausa, bloqueios };
}

export function bloquearConta(plataforma, { contaId, motivo, agora = new Date() }) {
  const m = motivoValido(motivo);
  if (!plataforma.prepare('SELECT 1 FROM contas WHERE id = ?').get(contaId)) throw new ErroBloqueio('Conta não encontrada.', 404);
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    if (plataforma.prepare('SELECT 1 FROM whatsapp_bloqueios WHERE conta_id = ?').get(contaId)) throw new ErroBloqueio('O WhatsApp desta conta já está bloqueado.', 409);
    plataforma.prepare('INSERT INTO whatsapp_bloqueios (conta_id, motivo, bloqueado_em) VALUES (?, ?, ?)').run(contaId, m, agora.toISOString());
    auditar(plataforma, { agora, ator: 'super_adm', acao: 'whatsapp_conta_bloqueada', contaId, detalhe: m });
    plataforma.exec('COMMIT');
  } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
}

export function desbloquearConta(plataforma, { contaId, motivo, agora = new Date() }) {
  const m = motivoValido(motivo);
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const r = plataforma.prepare('DELETE FROM whatsapp_bloqueios WHERE conta_id = ?').run(contaId);
    if (r.changes === 0) throw new ErroBloqueio('O WhatsApp desta conta não está bloqueado.', 409);
    auditar(plataforma, { agora, ator: 'super_adm', acao: 'whatsapp_conta_desbloqueada', contaId, detalhe: m });
    plataforma.exec('COMMIT');
  } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
}

export function definirPausaGlobal(plataforma, { ativa, motivo, agora = new Date() }) {
  if (typeof ativa !== 'boolean') throw new ErroBloqueio('Informe se a pausa fica ativa (sim ou não).');
  const m = motivoValido(motivo);
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const existe = Boolean(plataforma.prepare('SELECT 1 FROM whatsapp_pausa_global WHERE id = 1').get());
    if (ativa === existe) throw new ErroBloqueio(ativa ? 'A pausa geral já está ativa.' : 'A pausa geral não está ativa.', 409);
    if (ativa) plataforma.prepare('INSERT INTO whatsapp_pausa_global (id, motivo, pausada_em) VALUES (1, ?, ?)').run(m, agora.toISOString());
    else plataforma.prepare('DELETE FROM whatsapp_pausa_global WHERE id = 1').run();
    auditar(plataforma, { agora, ator: 'super_adm', acao: ativa ? 'whatsapp_pausa_global_ligada' : 'whatsapp_pausa_global_desligada', detalhe: m });
    plataforma.exec('COMMIT');
  } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
}

// ── api-app: a empresa apertou o botão de emergência (só metadado na auditoria da plataforma) ─────────────────────────────
export const auditarEmergenciaDaEmpresa = (plataforma, contaId, agora = new Date()) => auditar(plataforma, {
  agora, ator: 'sistema', acao: 'whatsapp_emergencia_empresa', contaId, detalhe: 'a empresa desligou e desconectou o WhatsApp pelo botão de emergência',
});

// ── worker: aplica os bloqueios novos (desconecta o número da conta bloqueada) ─────────────────────────────────────────────
// `desligar(contaId)` faz o lado privado (interruptor, fila, logout). Só marca aplicado_em quando o desligamento local deu certo.
export async function aplicarBloqueiosPendentes(plataforma, desligar, agora = new Date()) {
  const pendentes = plataforma.prepare('SELECT conta_id AS contaId FROM whatsapp_bloqueios WHERE aplicado_em IS NULL').all();
  let aplicados = 0;
  for (const { contaId } of pendentes) {
    await desligar(contaId);
    const r = plataforma.prepare('UPDATE whatsapp_bloqueios SET aplicado_em = ? WHERE conta_id = ? AND aplicado_em IS NULL').run(agora.toISOString(), contaId);
    if (r.changes) { aplicados += 1; auditar(plataforma, { agora, ator: 'sistema', acao: 'whatsapp_bloqueio_aplicado', contaId, detalhe: 'envios desligados, fila cancelada e número desconectado' }); }
  }
  return aplicados;
}
