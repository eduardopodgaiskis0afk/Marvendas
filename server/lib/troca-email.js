import { mensagemTrocaEmailAntigo, mensagemTrocaEmailNovo } from './email.js';

// Aplica as trocas de e-mail de LOGIN pedidas pelo Super ADM (T20). Roda no worker/app, que alcançam o privado.db (o Super ADM
// nunca vê nem altera o e-mail de login diretamente). Cada troca: confere unicidade, grava, encerra as sessões da conta, invalida
// links de senha pendentes e AVISA O E-MAIL ANTIGO E O NOVO. Idempotente: troca resolvida não roda de novo.
export async function aplicarTrocasEmail({ privado, plataforma, email, agora = new Date(), logger }) {
  const pendentes = plataforma.prepare("SELECT id, conta_id, novo_email FROM trocas_email WHERE estado = 'PENDENTE' ORDER BY id LIMIT 20").all();
  const resolver = plataforma.prepare('UPDATE trocas_email SET estado = ?, resolvida_em = ?, falha = ? WHERE id = ? AND estado = \'PENDENTE\'');
  const auditar = plataforma.prepare("INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, 'sistema', ?, ?, ?)");
  const r = { aplicadas: 0, falhas: 0 };

  for (const t of pendentes) {
    const em = agora.toISOString();
    const falhar = (codigo) => { resolver.run('FALHOU', em, codigo, t.id); auditar.run(em, 'troca_email_falhou', t.conta_id, `troca ${t.id}: ${codigo}`); r.falhas += 1; };
    const u = privado.prepare("SELECT id, nome, email FROM usuarios WHERE id = ? AND papel = 'admin'").get(t.conta_id);
    if (!u) { falhar('CONTA_INEXISTENTE'); continue; }
    if (u.email === t.novo_email) { falhar('EMAIL_IGUAL'); continue; }
    if (privado.prepare('SELECT 1 FROM usuarios WHERE email = ? AND id <> ?').get(t.novo_email, u.id)) { falhar('EMAIL_EM_USO'); continue; }
    const antigo = u.email;
    privado.exec('BEGIN IMMEDIATE');
    try {
      privado.prepare('UPDATE usuarios SET email = ? WHERE id = ?').run(t.novo_email, u.id);
      privado.prepare('DELETE FROM sessoes WHERE usuario_id = ?').run(u.id);
      privado.prepare('UPDATE senha_resets SET expira_em = ? WHERE usuario_id = ? AND usado_em IS NULL AND expira_em > ?').run(em, u.id, em);
      privado.exec('COMMIT');
    } catch (e) {
      privado.exec('ROLLBACK');
      logger?.erro('troca_email_falhou', { erro: e });
      falhar('ERRO_INTERNO');
      continue;
    }
    resolver.run('APLICADA', em, null, t.id);
    auditar.run(em, 'troca_email_aplicada', t.conta_id, `troca ${t.id}`);
    r.aplicadas += 1;
    // avisos aos DOIS e-mails (melhor esforço: a troca já valeu; falha de envio só é registrada, sem o endereço)
    for (const [para, msg] of [[antigo, mensagemTrocaEmailAntigo({ nome: u.nome, novo: t.novo_email })], [t.novo_email, mensagemTrocaEmailNovo({ nome: u.nome })]]) {
      try { await email.enviar({ para, ...msg }); } catch (e) { logger?.erro('troca_email_aviso_falhou', { erro: e }); }
    }
  }
  return r;
}
