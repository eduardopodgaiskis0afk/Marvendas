-- privado.db: ponte de identidade do Super ADM para o PRÓPRIO ambiente.
-- A designação da conta de uso próprio mora AQUI (o processo do Super ADM não abre este arquivo): é ela, e não o
-- espelho em plataforma.db, que decide para qual conta o bilhete leva.

CREATE TABLE ponte_config (
  id          INTEGER PRIMARY KEY CHECK (id = 1),   -- no máximo UMA conta de uso próprio
  conta_id    INTEGER NOT NULL REFERENCES usuarios(id),
  definida_em TEXT NOT NULL
);

-- Bilhetes já usados (uso único). Limpos depois de alguns minutos: o bilhete só vale 60 s.
CREATE TABLE ponte_usados (
  jti      TEXT PRIMARY KEY,
  usado_em TEXT NOT NULL
);
