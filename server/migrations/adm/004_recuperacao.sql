-- adm.db: recuperação de acesso do Super ADM (e-mail oficial + código temporário + 2FA, ou chave de resgate).

-- Usar uma chave de resgate "queima" a confiança no lote: o painel avisa para regenerar (as antigas morrem).
ALTER TABLE adm_seguranca ADD COLUMN forcar_rotacao_chaves INTEGER NOT NULL DEFAULT 0 CHECK (forcar_rotacao_chaves IN (0, 1));

-- Código temporário enviado ao e-mail oficial: 8 dígitos, 10 min, 5 tentativas, uso único. Só o HMAC fica guardado.
CREATE TABLE adm_recuperacoes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  sal         TEXT NOT NULL,
  otp_hash    TEXT NOT NULL,
  criado_em   TEXT NOT NULL,
  expira_em   TEXT NOT NULL,
  tentativas  INTEGER NOT NULL DEFAULT 0,
  usado_em    TEXT
);

-- "App perdido": chave de resgate + código do e-mail abrem uma etapa de 15 min em que o novo segredo TOTP fica
-- PENDENTE (cifrado) até o primeiro código do aplicativo novo confirmar. Só então o fator é trocado.
CREATE TABLE adm_recuperacao_tickets (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash            TEXT NOT NULL UNIQUE,
  totp_pendente_cifrado TEXT NOT NULL,
  chave_numero          INTEGER NOT NULL,
  otp_id                INTEGER NOT NULL,
  criado_em             TEXT NOT NULL,
  expira_em             TEXT NOT NULL,
  tentativas            INTEGER NOT NULL DEFAULT 0,
  usado_em              TEXT
);
