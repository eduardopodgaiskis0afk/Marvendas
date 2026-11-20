-- Sessões de login no servidor. O token opaco só existe no cookie do navegador;
-- no banco fica apenas o SHA-256 dele (vazar o banco não vaza sessões válidas).
-- Vantagem sobre JWT: dá para revogar (logout, troca de senha) na hora.
CREATE TABLE sessoes (
  id_hash    TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criada_em  TEXT NOT NULL,
  expira_em  TEXT NOT NULL
);
CREATE INDEX idx_sessoes_usuario ON sessoes(usuario_id);
CREATE INDEX idx_sessoes_expira  ON sessoes(expira_em);
