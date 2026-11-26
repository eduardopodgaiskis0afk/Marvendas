-- T35b: régua automática. Cada aviso é identificado por (cobrança, tipo, etapa, vencimento a que se refere): se o vencimento
-- mudar, os avisos do vencimento antigo não bloqueiam os do novo (reprogramação). Só ENVIADA/PENDENTE ocupam a chave: uma
-- tentativa que FALHOU pode ser repetida (a régua desiste depois de 3 falhas).
ALTER TABLE mensagens_outbox ADD COLUMN vencimento_ref TEXT CHECK (vencimento_ref IS NULL OR vencimento_ref GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
DROP INDEX uq_outbox_cobranca_tipo;
CREATE UNIQUE INDEX uq_outbox_regua ON mensagens_outbox (cobranca_id, tipo, finalidade, vencimento_ref)
  WHERE cobranca_id IS NOT NULL AND tipo <> 'MANUAL' AND estado IN ('PENDENTE', 'ENVIADA');
CREATE INDEX idx_outbox_cobranca ON mensagens_outbox (cobranca_id) WHERE cobranca_id IS NOT NULL;

-- Batimento do worker: uma linha só. A tela mostra "Automação ativa · última verificação há N min" a partir dela.
CREATE TABLE automacao_heartbeat (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  em          TEXT NOT NULL,
  duracao_ms  INTEGER NOT NULL CHECK (duracao_ms >= 0),
  ciclos      INTEGER NOT NULL DEFAULT 0,
  ultimo_erro TEXT CHECK (ultimo_erro IS NULL OR length(ultimo_erro) <= 200),
  erro_em     TEXT
);
