-- Domínio: produtos, clientes e cobranças. Toda linha pertence a um dono (owner_id).
-- Dinheiro em CENTAVOS (inteiro). Datas de vencimento como 'YYYY-MM-DD' (fuso America/Sao_Paulo,
-- calculadas no servidor). Timestamps em UTC (CURRENT_TIMESTAMP).

CREATE TABLE produtos (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome           TEXT NOT NULL CHECK (length(trim(nome)) > 0),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos >= 0),
  -- NULL = produto sem validade (não vence)
  dias_validade  INTEGER CHECK (dias_validade IS NULL OR dias_validade > 0),
  arquivado_em   TEXT,
  criado_em      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_produtos_owner ON produtos(owner_id);

CREATE TABLE clientes (
  id                        INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id                  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome                      TEXT NOT NULL CHECK (length(trim(nome)) > 0),
  -- Telefone E.164 (+5511999999999) ou e-mail. T10 troca por coluna criptografada + hash.
  contato                   TEXT,
  produto_id                INTEGER REFERENCES produtos(id) ON DELETE RESTRICT,
  vencimento                TEXT CHECK (vencimento IS NULL OR vencimento GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  renovado_em               TEXT,
  consentimento_whatsapp_em TEXT,
  opt_out_whatsapp          INTEGER NOT NULL DEFAULT 0 CHECK (opt_out_whatsapp IN (0, 1)),
  -- Exclusão lógica: cobranças e histórico continuam consistentes
  excluido_em               TEXT,
  criado_em                 TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_clientes_owner      ON clientes(owner_id, excluido_em);
CREATE INDEX idx_clientes_vencimento ON clientes(owner_id, vencimento);

CREATE TABLE cobrancas (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  cliente_id     INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
  produto_id     INTEGER REFERENCES produtos(id) ON DELETE RESTRICT,
  -- Snapshot: valor e vencimento ficam congelados na criação da cobrança
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos >= 0),
  vencimento_ref TEXT NOT NULL CHECK (vencimento_ref GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  estado         TEXT NOT NULL DEFAULT 'PENDENTE'
                 CHECK (estado IN ('PENDENTE', 'PAGA', 'EXPIRADA', 'CANCELADA', 'REVISAO_MANUAL')),
  -- Preenchidos na Fase 3 (pagamento). UNIQUE garante idempotência da baixa.
  provider_txid  TEXT UNIQUE,
  pago_em        TEXT,
  criado_em      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (estado <> 'PAGA' OR pago_em IS NOT NULL)
);
CREATE INDEX idx_cobrancas_owner_estado ON cobrancas(owner_id, estado);
CREATE INDEX idx_cobrancas_cliente      ON cobrancas(cliente_id);
-- No máximo UMA cobrança aberta por cliente e vencimento (evita cobrança duplicada)
CREATE UNIQUE INDEX uq_cobranca_aberta ON cobrancas(cliente_id, vencimento_ref)
  WHERE estado IN ('PENDENTE', 'REVISAO_MANUAL');
