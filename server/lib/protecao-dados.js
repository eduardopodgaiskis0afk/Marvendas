// Proteção dos dados pessoais dos clientes: cifragem do contato, migração das linhas antigas,
// anonimização e retenção. A cripto em si está em cripto.js; aqui ela é aplicada ao banco.

// O texto cifrado fica amarrado à CONTA dona (AAD): copiá-lo para outra conta não decifra.
export const aadConta = (ownerId) => `conta:${ownerId}`;

// Índice cego de busca. Inclui a CONTA na entrada: o mesmo telefone em contas diferentes gera hashes
// diferentes, então ninguém com acesso ao arquivo do banco correlaciona clientes entre contas.
export const hashContato = (cripto, valor, ownerId) => cripto.hash(`${aadConta(ownerId)}|${valor}`);

// { contato, contatoHash } prontos para gravar. `valor` é o contato já normalizado (ou null).
export function protegerContato(cripto, valor, ownerId) {
  if (valor === null || valor === undefined) return { contato: null, contatoHash: null };
  return { contato: cripto.cifrar(valor, aadConta(ownerId)), contatoHash: hashContato(cripto, valor, ownerId) };
}

// Lê o contato de uma linha. Se uma linha estiver corrompida/adulterada, NÃO derruba a listagem inteira:
// devolve null e deixa o chamador registrar o problema.
export function lerContato(cripto, linha) {
  if (!linha.contato) return { contato: null, indisponivel: false };
  try {
    return { contato: cripto.decifrar(linha.contato, aadConta(linha.owner_id)), indisponivel: false };
  } catch {
    return { contato: null, indisponivel: true };
  }
}

// Roda na inicialização, depois das migrações e antes de atender requisições:
//  - cifra contatos que ainda estão em claro (bancos criados antes da T10);
//  - recifra o que está com chave antiga (rotação de CHAVE_MESTRA);
//  - recalcula o hash quando a chave de hash mudou ou faltava.
// Idempotente: rodar de novo não altera nada.
export function protegerContatos(db, cripto) {
  const linhas = db.prepare('SELECT id, owner_id, contato, contato_hash FROM clientes WHERE contato IS NOT NULL').all();
  const atualizar = db.prepare('UPDATE clientes SET contato = ?, contato_hash = ? WHERE id = ?');
  let cifrados = 0;
  let recifrados = 0;

  db.exec('BEGIN');
  try {
    for (const l of linhas) {
      const aad = aadConta(l.owner_id);
      const emClaro = !cripto.ehCifrado(l.contato);
      const chaveAntiga = cripto.precisaRecifrar(l.contato);
      const claro = emClaro ? l.contato : cripto.decifrar(l.contato, aad);
      const hash = hashContato(cripto, claro, l.owner_id);
      if (!emClaro && !chaveAntiga && l.contato_hash === hash) continue;
      atualizar.run(chaveAntiga || emClaro ? cripto.cifrar(claro, aad) : l.contato, hash, l.id);
      if (emClaro) cifrados += 1; else recifrados += 1;
    }
    db.exec('COMMIT');
  } catch (erro) {
    db.exec('ROLLBACK');
    throw erro;
  }
  return { cifrados, recifrados };
}

// Anonimiza um cliente: apaga o dado pessoal e mantém só o que a lei manda guardar (cobranças, que
// não têm dado pessoal). Idempotente. Devolve quantas linhas mudaram (0 = não existe nessa conta).
export const SQL_ANONIMIZAR = `
  UPDATE clientes
     SET nome = 'Cliente anonimizado', contato = NULL, contato_hash = NULL, notas = NULL,
         consentimento_whatsapp_em = NULL,
         excluido_em = COALESCE(excluido_em, CURRENT_TIMESTAMP),
         anonimizado_em = COALESCE(anonimizado_em, CURRENT_TIMESTAMP)`;

// Política de retenção: cliente excluído é anonimizado automaticamente depois de `dias` dias.
// (Cliente ativo é mantido enquanto durar a relação comercial.)
// Mensagens simuladas trazem nome e telefone do cliente: somem junto com a anonimização dele.
export const apagarSimulacaoDeAnonimizados = (db) => {
  // O6: envios agendados de cliente anonimizado são cancelados e o texto cifrado some junto
  db.prepare("UPDATE mensagens_agendadas SET estado = 'CANCELADA', motivo = 'CLIENTE_REMOVIDO', texto_cifrado = NULL WHERE estado IN ('AGENDADA', 'FALHOU', 'BLOQUEADA') AND cliente_id IN (SELECT id FROM clientes WHERE anonimizado_em IS NOT NULL)").run();
  return Number(db.prepare('DELETE FROM whatsapp_simulacao WHERE cliente_id IN (SELECT id FROM clientes WHERE anonimizado_em IS NOT NULL)').run().changes);
};

export function anonimizarExcluidosAntigos(db, { dias, agora = new Date() }) {
  const corte = new Date(agora.getTime() - dias * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');
  const info = db.prepare(
    `${SQL_ANONIMIZAR} WHERE excluido_em IS NOT NULL AND anonimizado_em IS NULL AND excluido_em < ?`
  ).run(corte);
  apagarSimulacaoDeAnonimizados(db);
  return Number(info.changes);
}
