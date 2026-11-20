-- adm.db: credenciais do Super ADM. Só o processo api-adm abre este arquivo.
-- NENHUM valor aqui é fixo no código: tudo é gravado pelo comando `npm run adm:setup` (uma única vez).

-- Existe no máximo UMA linha (id = 1): o Super ADM é único, garantido pelo banco e não só pelo código.
CREATE TABLE adm_usuario (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  username          TEXT NOT NULL CHECK (length(username) BETWEEN 3 AND 64),
  senha_hash        TEXT NOT NULL,                 -- bcrypt sobre SHA-256 da senha (sem limite de 72 bytes)
  senha_alterada_em TEXT NOT NULL,
  criado_em         TEXT NOT NULL
);

CREATE TABLE adm_seguranca (
  id                       INTEGER PRIMARY KEY CHECK (id = 1),
  -- e-mail oficial de recuperação: cifrado (CHAVE_ADM) + índice cego para comparação sem decifrar
  email_cifrado            TEXT NOT NULL,
  email_hash               TEXT NOT NULL,
  -- troca de e-mail: só vale para recuperação depois da carência (24 h); o antigo continua valendo até lá
  email_pendente_cifrado   TEXT,
  email_pendente_hash      TEXT,
  email_pendente_ativa_em  TEXT,
  -- segredo TOTP cifrado; o "pendente" existe só durante a reconfiguração, até o primeiro código ser confirmado
  totp_cifrado             TEXT NOT NULL,
  totp_pendente_cifrado    TEXT,
  totp_ultimo_passo        INTEGER NOT NULL DEFAULT 0,   -- anti-replay: um código já aceito nunca vale de novo
  chaves_geradas_em        TEXT NOT NULL,
  setup_concluido_em       TEXT NOT NULL,
  CHECK ((email_pendente_cifrado IS NULL) = (email_pendente_hash IS NULL)),
  CHECK ((email_pendente_cifrado IS NULL) = (email_pendente_ativa_em IS NULL))
);

-- Chaves de resgate offline: SÓ o hash (scrypt com sal próprio). A chave em si aparece uma única vez, no setup.
CREATE TABLE adm_chaves_resgate (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  lote      INTEGER NOT NULL,                      -- cada regeneração cria um lote novo; os antigos morrem
  numero    INTEGER NOT NULL CHECK (numero BETWEEN 1 AND 10),
  sal       TEXT NOT NULL,
  hash      TEXT NOT NULL,
  usada_em  TEXT,
  UNIQUE (lote, numero)
);
