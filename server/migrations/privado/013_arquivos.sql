-- T26: arquivos do comprador (imagens de plano; depois logos). Guardados no banco, já reescritos (lib/imagem.js).
-- O id é aleatório (32 hex) e NUNCA vira URL pública: só rotas autenticadas da própria conta entregam o conteúdo.
CREATE TABLE arquivos (
  id        TEXT PRIMARY KEY CHECK (length(id) = 32),
  owner_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  mime      TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes     BLOB NOT NULL CHECK (length(bytes) BETWEEN 1 AND 500000),
  largura   INTEGER NOT NULL,
  altura    INTEGER NOT NULL,
  criado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_arquivos_owner ON arquivos (owner_id);

ALTER TABLE produtos ADD COLUMN imagem_arquivo_id TEXT REFERENCES arquivos(id) ON DELETE SET NULL;
