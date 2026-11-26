-- S4: alteração "só na próxima cobrança". Um ajuste pontual vale para UMA cobrança e depois some do caminho:
-- fica guardado até ser aplicado (a cobrança nasce com o valor dele) ou descartado (uma mudança "nas futuras" o substitui).
CREATE TABLE contratacao_ajustes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  contratacao_id INTEGER NOT NULL REFERENCES contratacoes(id) ON DELETE CASCADE,
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos BETWEEN 0 AND 99999999),
  usuario_id     INTEGER,
  criado_em      TEXT NOT NULL,
  aplicado_em    TEXT,
  cobranca_id    INTEGER REFERENCES cobrancas(id),
  descartado_em  TEXT
);
-- no máximo UM ajuste aberto por contratação
CREATE UNIQUE INDEX uq_ajuste_aberto ON contratacao_ajustes (contratacao_id) WHERE aplicado_em IS NULL AND descartado_em IS NULL;

CREATE TRIGGER contratacao_ajustes_empresa BEFORE INSERT ON contratacao_ajustes
WHEN NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND owner_id = NEW.owner_id)
BEGIN SELECT RAISE(ABORT, 'ajuste fora da empresa'); END;
