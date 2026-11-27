-- O7: estado do sistema visível pelo Super ADM — SÓ metadados e números (nada de cliente, mensagem, número ou credencial).
--   sistema_batimento: último sinal de vida do worker (a automação). Sem batimento recente = automação parada.
--   envios_conta: contadores de envio das últimas 24 h por conta (números), publicados pelo worker.
CREATE TABLE sistema_batimento (
  processo TEXT PRIMARY KEY CHECK (processo IN ('worker')),
  em       TEXT NOT NULL CHECK (em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z')
);

CREATE TABLE envios_conta (
  conta_id        INTEGER PRIMARY KEY,
  enviadas_24h    INTEGER NOT NULL DEFAULT 0 CHECK (enviadas_24h >= 0),
  falhas_24h      INTEGER NOT NULL DEFAULT 0 CHECK (falhas_24h >= 0),
  bloqueadas_24h  INTEGER NOT NULL DEFAULT 0 CHECK (bloqueadas_24h >= 0),
  agendadas       INTEGER NOT NULL DEFAULT 0 CHECK (agendadas >= 0),
  atualizado_em   TEXT NOT NULL CHECK (atualizado_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z')
);
