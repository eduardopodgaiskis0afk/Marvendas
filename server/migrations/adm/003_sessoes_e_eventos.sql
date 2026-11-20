-- adm.db: login em duas etapas, sessões, bloqueio progressivo, alertas e histórico de segurança do Super ADM.

-- Depois de "Não fui eu", o acesso por senha fica suspenso até a recuperação (T13d) ser concluída.
ALTER TABLE adm_usuario ADD COLUMN exigir_recuperacao INTEGER NOT NULL DEFAULT 0 CHECK (exigir_recuperacao IN (0, 1));

-- Etapa intermediária: a senha foi aceita e falta o código do aplicativo. O token vale 5 min, 5 tentativas, uma vez.
CREATE TABLE adm_login_pendente (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash  TEXT NOT NULL UNIQUE,
  criado_em   TEXT NOT NULL,
  expira_em   TEXT NOT NULL,
  tentativas  INTEGER NOT NULL DEFAULT 0,
  usado_em    TEXT
);

-- Sessões: token opaco só em hash. 2 h no máximo + 20 min sem uso. "Revogada" derruba na hora.
CREATE TABLE adm_sessoes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  id_hash       TEXT NOT NULL UNIQUE,
  criada_em     TEXT NOT NULL,
  expira_em     TEXT NOT NULL,
  ocioso_ate    TEXT NOT NULL,
  ultimo_uso_em TEXT NOT NULL,
  ua_resumo     TEXT NOT NULL DEFAULT '',     -- "Chrome em Windows" (nunca o User-Agent inteiro)
  rede_aprox    TEXT NOT NULL DEFAULT '',     -- "187.12.x.x" (nunca o IP completo)
  step_up_ate   TEXT,                         -- confirmou senha + 2FA recentemente (10 min)
  revogada_em   TEXT,
  motivo_revogacao TEXT
);
CREATE INDEX idx_adm_sessoes_ativas ON adm_sessoes (revogada_em, expira_em);

-- Bloqueio progressivo. Chaves: 'conta' e 'ip:<hash do ip>'.
CREATE TABLE adm_tentativas (
  chave         TEXT PRIMARY KEY,
  falhas        INTEGER NOT NULL,
  bloqueado_ate TEXT,
  atualizado_em TEXT NOT NULL
);

-- Link "Não fui eu" dos e-mails de alerta: uso único, 24 h, só em hash.
CREATE TABLE adm_nao_fui_eu (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash  TEXT NOT NULL UNIQUE,
  criado_em   TEXT NOT NULL,
  expira_em   TEXT NOT NULL,
  usado_em    TEXT
);

-- Histórico de segurança: SÓ ACRESCENTA (gatilhos recusam editar e apagar). Nunca guarda senha, código, usuário
-- digitado nem IP completo.
CREATE TABLE adm_eventos_seguranca (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  em         TEXT NOT NULL,
  tipo       TEXT NOT NULL,
  rede_aprox TEXT NOT NULL DEFAULT '',
  ua_resumo  TEXT NOT NULL DEFAULT '',
  detalhe    TEXT NOT NULL DEFAULT '' CHECK (length(detalhe) <= 200)
);
CREATE INDEX idx_adm_eventos_em ON adm_eventos_seguranca (em);

CREATE TRIGGER adm_eventos_sem_update BEFORE UPDATE ON adm_eventos_seguranca
BEGIN SELECT RAISE(ABORT, 'adm_eventos_seguranca é somente de acréscimo'); END;
CREATE TRIGGER adm_eventos_sem_delete BEFORE DELETE ON adm_eventos_seguranca
BEGIN SELECT RAISE(ABORT, 'adm_eventos_seguranca é somente de acréscimo'); END;
