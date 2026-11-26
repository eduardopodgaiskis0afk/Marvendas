-- plataforma.db: ativação manual (venda direta), faturamento manual e troca de e-mail (T20). Só dados COMERCIAIS do contrato:
-- nada de cliente final. O Super ADM nunca vê nem define a senha do comprador: ele cria um CONVITE e o comprador escolhe a
-- própria senha pelo link (o aceite acontece no app dos compradores, que é quem tem o privado.db).

CREATE TABLE convites_ativacao (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  chave        TEXT NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 64),   -- idempotência: repetir a mesma chave não cria outro
  payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),               -- mesma chave com dados diferentes é recusada
  nome         TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 1 AND 100),
  email        TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  plano_nome   TEXT CHECK (plano_nome IS NULL OR length(trim(plano_nome)) BETWEEN 1 AND 60),
  valor_centavos INTEGER CHECK (valor_centavos IS NULL OR valor_centavos BETWEEN 0 AND 99999999),
  duracao_dias INTEGER CHECK (duracao_dias IS NULL OR duracao_dias BETWEEN 1 AND 3650),
  vence_em     TEXT CHECK (vence_em IS NULL OR vence_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  limite       INTEGER CHECK (limite IS NULL OR limite >= 0),
  token_hash   TEXT UNIQUE CHECK (token_hash IS NULL OR length(token_hash) = 64),  -- só o hash; o token vai por e-mail e some depois do uso
  estado       TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (estado IN ('PENDENTE', 'USADO', 'CANCELADO')),
  criado_em    TEXT NOT NULL,
  expira_em    TEXT NOT NULL,
  enviado_em   TEXT,
  usado_em     TEXT,
  conta_id     INTEGER,
  CHECK ((estado = 'PENDENTE') = (token_hash IS NOT NULL)),
  CHECK ((estado = 'USADO') = (usado_em IS NOT NULL))
);
-- um convite pendente por e-mail
CREATE UNIQUE INDEX uq_convite_pendente_email ON convites_ativacao (lower(email)) WHERE estado = 'PENDENTE';

-- Faturamento manual: cada pagamento recebido por fora (Pix direto). Idempotente pela chave.
CREATE TABLE pagamentos_manuais (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  chave          TEXT NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 64),
  payload_hash   TEXT NOT NULL CHECK (length(payload_hash) = 64),
  conta_id       INTEGER,
  convite_id     INTEGER REFERENCES convites_ativacao(id),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos BETWEEN 0 AND 99999999),
  referencia_dias INTEGER CHECK (referencia_dias IS NULL OR referencia_dias BETWEEN 1 AND 3650),
  recebido_em    TEXT NOT NULL CHECK (recebido_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  motivo         TEXT NOT NULL CHECK (length(motivo) BETWEEN 3 AND 160),
  criado_em      TEXT NOT NULL,
  CHECK (conta_id IS NOT NULL OR convite_id IS NOT NULL)
);
CREATE INDEX idx_pagamentos_manuais_conta ON pagamentos_manuais (conta_id);
-- faturamento só acrescenta: ninguém reescreve ou apaga um pagamento registrado (o vínculo com a conta é a única atualização)
CREATE TRIGGER pagamentos_manuais_imutavel BEFORE UPDATE ON pagamentos_manuais
WHEN NEW.chave <> OLD.chave OR NEW.valor_centavos <> OLD.valor_centavos OR NEW.recebido_em <> OLD.recebido_em OR NEW.motivo <> OLD.motivo
  OR NEW.payload_hash <> OLD.payload_hash OR NEW.referencia_dias IS NOT OLD.referencia_dias OR NEW.criado_em <> OLD.criado_em
  OR (OLD.conta_id IS NOT NULL AND NEW.conta_id IS NOT OLD.conta_id)
BEGIN SELECT RAISE(ABORT, 'pagamento registrado não pode ser alterado'); END;
CREATE TRIGGER pagamentos_manuais_sem_delete BEFORE DELETE ON pagamentos_manuais
BEGIN SELECT RAISE(ABORT, 'pagamento registrado não pode ser apagado'); END;

-- Troca do e-mail de LOGIN: o Super ADM só PEDE (com motivo, senha e 2FA); quem aplica é o app/worker, que alcança o privado.db,
-- avisando o e-mail antigo e o novo. O e-mail antigo nunca passa por aqui.
CREATE TABLE trocas_email (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  conta_id    INTEGER NOT NULL,
  novo_email  TEXT NOT NULL CHECK (length(novo_email) BETWEEN 3 AND 254),
  motivo      TEXT NOT NULL CHECK (length(motivo) BETWEEN 3 AND 160),
  criada_em   TEXT NOT NULL,
  estado      TEXT NOT NULL DEFAULT 'PENDENTE' CHECK (estado IN ('PENDENTE', 'APLICADA', 'FALHOU')),
  resolvida_em TEXT,
  falha       TEXT CHECK (falha IS NULL OR length(falha) <= 60)
);
CREATE UNIQUE INDEX uq_troca_email_pendente ON trocas_email (conta_id) WHERE estado = 'PENDENTE';
