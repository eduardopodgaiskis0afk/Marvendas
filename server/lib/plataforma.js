// Ponte ESTREITA entre o privado.db e o plataforma.db. É o único lugar onde dados do comprador viram
// informação da plataforma, e só como NÚMEROS e BOOLEANOS (uso x limite, serviço conectado ou não).
// Nenhum texto do comprador (nome de cliente, WhatsApp, plano, credencial) atravessa esta ponte.

const iso = (agora) => agora.toISOString();

// Garante que a conta exista na plataforma (e suas linhas de métricas zeradas). Idempotente.
export function garantirConta(plataforma, { id, nome, origem = 'cadastro' }, agora = new Date()) {
  const t = iso(agora);
  plataforma.prepare(
    "INSERT INTO contas (id, nome, status, origem, criada_em) VALUES (?, ?, 'ATIVO', ?, ?) ON CONFLICT(id) DO NOTHING"
  ).run(id, nome, origem, t);
  plataforma.prepare('INSERT OR IGNORE INTO uso_conta (conta_id, clientes_em_uso, atualizado_em) VALUES (?, 0, ?)').run(id, t);
  plataforma.prepare('INSERT OR IGNORE INTO status_servicos (conta_id, atualizado_em) VALUES (?, ?)').run(id, t);
}

// Recalcula "clientes em uso" a partir da FONTE DA VERDADE (privado.db) e publica só o número.
export function publicarUso(plataforma, privado, contaId, agora = new Date()) {
  const { n } = privado.prepare('SELECT count(*) AS n FROM clientes WHERE owner_id = ? AND excluido_em IS NULL').get(contaId);
  plataforma.prepare(
    `INSERT INTO uso_conta (conta_id, clientes_em_uso, atualizado_em) VALUES (?, ?, ?)
     ON CONFLICT(conta_id) DO UPDATE SET clientes_em_uso = excluded.clientes_em_uso, atualizado_em = excluded.atualizado_em`
  ).run(contaId, n, iso(agora));
  return n;
}

// Publica o checklist booleano de um serviço. `valor` é estritamente 0/1.
export function publicarServico(plataforma, contaId, servico, valor, agora = new Date()) {
  if (!['whatsapp_conectado', 'pagamento_configurado'].includes(servico)) throw new Error('Serviço desconhecido.');
  plataforma.prepare(
    `UPDATE status_servicos SET ${servico} = ?, atualizado_em = ? WHERE conta_id = ?`
  ).run(valor ? 1 : 0, iso(agora), contaId);
}

// Cria as contas que faltam a partir dos admins do privado.db (ids preservados: conta = admin dono).
// Cobre bancos legados (anteriores à T12) e qualquer falha pontual na criação.
export function sincronizarContas(plataforma, privado, agora = new Date(), origem = 'legado') {
  const admins = privado.prepare("SELECT id, nome FROM usuarios WHERE papel = 'admin'").all();
  const existentes = new Set(plataforma.prepare('SELECT id FROM contas').all().map((c) => c.id));
  let criadas = 0;
  for (const a of admins) {
    if (existentes.has(a.id)) continue;
    garantirConta(plataforma, { id: a.id, nome: a.nome, origem }, agora);
    criadas += 1;
  }
  return criadas;
}

// O espelho `contas.uso_proprio` (plataforma.db, que o Super ADM escreve) deve refletir a designação autoritativa
// (`ponte_config`, privado.db). Qualquer divergência (inclusive adulteração) é corrigida aqui. Devolve true se mudou.
export function realinharUsoProprio(plataforma, privado) {
  const alvo = privado.prepare('SELECT conta_id FROM ponte_config WHERE id = 1').get()?.conta_id ?? null;
  const marcadas = plataforma.prepare('SELECT id FROM contas WHERE uso_proprio = 1').all().map((c) => c.id);
  if (marcadas.length === (alvo === null ? 0 : 1) && (alvo === null || marcadas[0] === alvo)) return false;
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    plataforma.prepare('UPDATE contas SET uso_proprio = 0 WHERE uso_proprio = 1 AND id IS NOT ?').run(alvo);
    if (alvo !== null) plataforma.prepare("UPDATE contas SET uso_proprio = 1 WHERE id = ? AND status = 'ATIVO'").run(alvo);
    plataforma.exec('COMMIT');
  } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
  return true;
}

// Job de reconciliação: contas faltantes, contadores divergentes e ÓRFÃOS (conta sem admin). Só devolve números/ids.
export function reconciliar(plataforma, privado, agora = new Date()) {
  const contasCriadas = sincronizarContas(plataforma, privado, agora);
  const admins = new Set(privado.prepare("SELECT id FROM usuarios WHERE papel = 'admin'").all().map((a) => a.id));
  const contas = plataforma.prepare('SELECT id FROM contas').all().map((c) => c.id);

  let usosCorrigidos = 0;
  for (const id of contas) {
    if (!admins.has(id)) continue;
    const antes = plataforma.prepare('SELECT clientes_em_uso AS n FROM uso_conta WHERE conta_id = ?').get(id)?.n;
    const depois = publicarUso(plataforma, privado, id, agora);
    if (antes !== depois) usosCorrigidos += 1;
  }
  const contasSemAdmin = contas.filter((id) => !admins.has(id));
  const usoProprioCorrigido = realinharUsoProprio(plataforma, privado);
  return { contasCriadas, usosCorrigidos, contasSemAdmin, usoProprioCorrigido };
}
