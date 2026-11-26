// Assinatura da conta no lado do comprador (T18). A fonte da verdade é o plataforma.db (o Super ADM edita lá); aqui existe uma
// CÓPIA (assinatura_local, no privado.db) para que o limite e a situação sejam conferidos na mesma instrução que grava o cliente.
// Só atravessam status, data de fim do acesso temporário e dois números (limite e clientes em uso).
const ATIVAS = new Set(['ATIVO', 'TEMPORARIO']);

const preparados = new WeakMap();
function sql(db) {
  if (!preparados.has(db)) {
    preparados.set(db, {
      ler: db.prepare('SELECT owner_id, status, temporario_ate, limite FROM assinatura_local WHERE owner_id = ?'),
      gravar: db.prepare(
        `INSERT INTO assinatura_local (owner_id, status, temporario_ate, limite, sincronizado_em) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (owner_id) DO UPDATE SET status = excluded.status, temporario_ate = excluded.temporario_ate, limite = excluded.limite, sincronizado_em = excluded.sincronizado_em`
      ),
      uso: db.prepare('SELECT COUNT(*) AS n FROM clientes WHERE owner_id = ? AND excluido_em IS NULL'),
      admin: db.prepare("SELECT 1 FROM usuarios WHERE id = ? AND papel = 'admin'"),
    });
  }
  return preparados.get(db);
}

export const lerAssinatura = (db, dono) => sql(db).ler.get(dono) ?? null;
export const clientesEmUso = (db, dono) => sql(db).uso.get(dono).n;

// Acesso temporário vencido já vale como DESATIVADO, mesmo antes do job de expiração rodar.
export function statusEfetivo(a, agora = new Date()) {
  if (!a) return 'ATIVO';
  return a.status === 'TEMPORARIO' && a.temporario_ate && a.temporario_ate <= agora.toISOString() ? 'DESATIVADO' : a.status;
}
// Sem cópia local (conta nova, banco de teste) = sem restrição.
export const assinaturaAtiva = (a, agora = new Date()) => ATIVAS.has(statusEfetivo(a, agora));

// Copia status e limite do plataforma.db. Só grava se mudou. Devolve a linha local (ou null se a conta ainda não existe lá).
export function sincronizarAssinatura(db, plataforma, dono, agora = new Date()) {
  const q = sql(db);
  const p = plataforma.prepare('SELECT c.status, c.temporario_ate, u.limite FROM contas c LEFT JOIN uso_conta u ON u.conta_id = c.id WHERE c.id = ?').get(dono);
  if (!p || !q.admin.get(dono)) return lerAssinatura(db, dono);
  const atual = q.ler.get(dono);
  const limite = p.limite ?? null;
  if (!atual || atual.status !== p.status || atual.temporario_ate !== (p.temporario_ate ?? null) || atual.limite !== limite) {
    q.gravar.run(dono, p.status, p.temporario_ate ?? null, limite, agora.toISOString());
  }
  return q.ler.get(dono);
}

export function sincronizarTodas(db, plataforma, agora = new Date()) {
  let n = 0;
  for (const { id } of plataforma.prepare('SELECT id FROM contas').all()) { sincronizarAssinatura(db, plataforma, id, agora); n += 1; }
  return n;
}

// Erro de gatilho do banco → resposta amigável. null = não é um erro de assinatura/limite.
export function traduzirErroAssinatura(e, db, dono) {
  const m = String(e?.message ?? '');
  if (m.includes('limite de clientes')) {
    const a = lerAssinatura(db, dono);
    const emUso = clientesEmUso(db, dono);
    return { status: 409, corpo: { erro: `Limite de clientes atingido (${emUso} de ${a?.limite ?? emUso}). Fale com o suporte para ampliar o seu limite.`, codigo: 'LIMITE_CLIENTES', limite: a?.limite ?? null, emUso } };
  }
  if (m.includes('telas acima do limite')) return { status: 400, corpo: { erro: 'O número de telas passa do limite do plano.', codigo: 'LIMITE_TELAS' } };
  if (m.includes('assinatura inativa')) return { status: 402, corpo: { erro: 'A assinatura desta conta não está ativa. Renove para voltar a usar.', codigo: 'ASSINATURA_INATIVA' } };
  return null;
}

// Quantas vagas faltam (null = sem limite). Para mensagens e para a importação em lote.
export function vagasRestantes(db, dono) {
  const a = lerAssinatura(db, dono);
  return a?.limite === null || a?.limite === undefined ? null : Math.max(0, a.limite - clientesEmUso(db, dono));
}
