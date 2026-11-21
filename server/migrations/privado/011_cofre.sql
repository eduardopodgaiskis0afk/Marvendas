-- Cofre de credenciais (T16): WRITE-ONLY. O segredo fica cifrado (AES-256-GCM, chave própria do cofre, AAD = conta+tipo).
-- Revogado = texto cifrado APAGADO (NULL). Só pode existir uma credencial ativa por (conta, tipo).
CREATE TABLE cofre_credenciais (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id        INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo            TEXT NOT NULL CHECK (tipo IN ('pagamento_token', 'pagamento_segredo_webhook', 'evolution_chave')),
  segredo_cifrado TEXT,
  configurado_em  TEXT NOT NULL,
  testado_em      TEXT,
  teste_ok        INTEGER CHECK (teste_ok IN (0, 1)),
  revogado_em     TEXT,
  CHECK ((revogado_em IS NULL) = (segredo_cifrado IS NOT NULL))
);
CREATE UNIQUE INDEX idx_cofre_ativa ON cofre_credenciais (owner_id, tipo) WHERE revogado_em IS NULL;

-- Histórico que só acrescenta (nunca guarda segredo, nem parte dele)
CREATE TABLE cofre_eventos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id   INTEGER NOT NULL,
  usuario_id INTEGER,
  em         TEXT NOT NULL,
  acao       TEXT NOT NULL CHECK (acao IN ('definido', 'revogado', 'testado')),
  tipo       TEXT NOT NULL,
  resultado  TEXT
);
CREATE TRIGGER cofre_eventos_sem_update BEFORE UPDATE ON cofre_eventos BEGIN SELECT RAISE(ABORT, 'cofre_eventos é append-only'); END;
CREATE TRIGGER cofre_eventos_sem_delete BEFORE DELETE ON cofre_eventos BEGIN SELECT RAISE(ABORT, 'cofre_eventos é append-only'); END;
