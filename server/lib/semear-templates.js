// Conta NOVA recebe uma cópia dos textos padrão do sistema (T21). `INSERT OR IGNORE` + índice único por escopo: nunca sobrescreve
// o que a empresa já tem. Falhar aqui não impede o cadastro (a conta usa os padrões do código). Contas antigas não são tocadas.
export function semearTemplates(db, plataforma, ownerId) {
  const linhas = plataforma.prepare('SELECT finalidade, conteudo FROM templates_sistema').all();
  const inserir = db.prepare('INSERT OR IGNORE INTO templates_mensagem (owner_id, finalidade, produto_id, conteudo, com_imagem, ativo) VALUES (?, ?, NULL, ?, 0, 1)');
  let n = 0;
  for (const l of linhas) n += Number(inserir.run(ownerId, l.finalidade, l.conteudo).changes);
  return n;
}
