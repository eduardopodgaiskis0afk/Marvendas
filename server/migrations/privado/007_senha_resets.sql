-- Recuperação de senha por e-mail. O token (256 bits aleatórios) só existe no link enviado ao usuário;
-- no banco fica apenas o SHA-256 dele, então vazar o banco não permite redefinir a senha de ninguém.
--   usado_em  = quando foi consumido (uso único)
--   expira_em = validade (30 min). Pedir um link novo "expira" os anteriores (expira_em = agora).
-- As linhas ficam um dia para contar quantos e-mails já foram enviados (anti-bombardeio de caixa postal).
CREATE TABLE senha_resets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  criado_em   TEXT NOT NULL,
  expira_em   TEXT NOT NULL,
  usado_em    TEXT
);
CREATE INDEX idx_senha_resets_usuario ON senha_resets(usuario_id, criado_em);
