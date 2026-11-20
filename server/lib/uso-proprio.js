import { garantirConta } from './plataforma.js';

// Designa a conta de uso próprio do dono da plataforma. Só quem tem acesso ao SERVIDOR faz isso (comando
// `npm run conta:uso-proprio`, processo app): não existe rota para designar, então nem o Super ADM comprometido
// consegue apontar a ponte para a conta de outro comprador.
export class ErroUsoProprio extends Error {}

export function designarUsoProprio({ db, plataforma, email, agora = new Date() }) {
  const mail = String(email ?? '').trim().toLowerCase();
  const u = mail ? db.prepare('SELECT id, nome, papel FROM usuarios WHERE email = ?').get(mail) : undefined;
  if (!u) throw new ErroUsoProprio('Nenhum usuário com esse e-mail.');
  if (u.papel !== 'admin') throw new ErroUsoProprio('A conta de uso próprio precisa ser a de um administrador (o dono da conta).');
  garantirConta(plataforma, { id: u.id, nome: u.nome, origem: 'manual' }, agora);
  const conta = plataforma.prepare('SELECT status FROM contas WHERE id = ?').get(u.id);
  if (conta.status !== 'ATIVO') throw new ErroUsoProprio('A conta de uso próprio precisa estar ATIVA.');

  // 1) espelho (plataforma.db) PRIMEIRO: se falhar, nada autoritativo mudou. 2) autoritativo (privado.db). Se o passo 2
  //    falhar, a reconciliação desfaz o espelho (a designação anterior continua valendo).
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    plataforma.prepare('UPDATE contas SET uso_proprio = 0 WHERE uso_proprio = 1 AND id <> ?').run(u.id);
    plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = ?').run(u.id);
    plataforma.exec('COMMIT');
  } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
  db.prepare(
    `INSERT INTO ponte_config (id, conta_id, definida_em) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET conta_id = excluded.conta_id, definida_em = excluded.definida_em`
  ).run(u.id, agora.toISOString());
  return { contaId: u.id, nome: u.nome };
}
