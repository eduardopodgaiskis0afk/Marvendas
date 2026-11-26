-- plataforma.db: endurecimento do que o Super ADM pode fazer (auditoria do Checkpoint C).
-- 1) Troca de e-mail de login: só vale DEPOIS de uma carência (72 h) e de o e-mail ANTIGO ser avisado com um link para CANCELAR.
--    O token do cancelamento é gerado pelo app/worker (nunca pelo Super ADM); aqui fica só o hash.
-- 2) Convite de ativação: o Super ADM só PEDE o envio; o token real é gerado pelo worker e vai direto ao e-mail do comprador.
CREATE TABLE trocas_email_nova (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  conta_id        INTEGER NOT NULL,
  novo_email      TEXT NOT NULL CHECK (length(novo_email) BETWEEN 3 AND 254),
  motivo          TEXT NOT NULL CHECK (length(motivo) BETWEEN 3 AND 160),
  criada_em       TEXT NOT NULL,
  aplicar_apos    TEXT NOT NULL,                                   -- fim da carência
  estado          TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (estado IN ('PENDENTE', 'APLICADA', 'FALHOU', 'CANCELADA')),
  cancelar_hash   TEXT UNIQUE CHECK (cancelar_hash IS NULL OR length(cancelar_hash) = 64),
  aviso_enviado_em TEXT,                                           -- só aplica depois que o e-mail antigo foi avisado
  resolvida_em    TEXT,
  falha           TEXT CHECK (falha IS NULL OR length(falha) <= 60)
);
INSERT INTO trocas_email_nova (id, conta_id, novo_email, motivo, criada_em, aplicar_apos, estado, resolvida_em, falha)
  SELECT id, conta_id, novo_email, motivo, criada_em, strftime('%Y-%m-%dT%H:%M:%fZ', criada_em, '+72 hours'), estado, resolvida_em, falha FROM trocas_email;
DROP TABLE trocas_email;
ALTER TABLE trocas_email_nova RENAME TO trocas_email;
CREATE UNIQUE INDEX uq_troca_email_pendente ON trocas_email (conta_id) WHERE estado = 'PENDENTE';

ALTER TABLE convites_ativacao ADD COLUMN envio_pendente INTEGER NOT NULL DEFAULT 0 CHECK (envio_pendente IN (0, 1));
