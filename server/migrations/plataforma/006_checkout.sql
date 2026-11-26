-- plataforma.db: venda automática do SaaS (T17). O pedido guarda um SNAPSHOT do plano (preço, duração, limite) no momento da
-- compra: mudar o plano depois não altera o que o comprador pagou. Só dados comerciais do comprador (nome, e-mail de contato,
-- WhatsApp); nada de cliente final. O pagamento chega por webhook assinado e é idempotente (cada evento do banco vale uma vez).
CREATE TABLE pedidos_checkout (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash     TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),         -- o comprador acompanha o pedido com um token; só o hash fica aqui
  id_externo     TEXT NOT NULL UNIQUE CHECK (length(id_externo) BETWEEN 8 AND 80),  -- identificador da cobrança no banco
  plano_id       INTEGER REFERENCES planos_sistema(id),
  plano_nome     TEXT NOT NULL CHECK (length(trim(plano_nome)) BETWEEN 1 AND 60),
  preco_centavos INTEGER NOT NULL CHECK (preco_centavos BETWEEN 1 AND 99999999),
  duracao_dias   INTEGER NOT NULL CHECK (duracao_dias BETWEEN 1 AND 3650),
  limite_clientes INTEGER CHECK (limite_clientes IS NULL OR limite_clientes >= 0),
  nome           TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 1 AND 100),
  email          TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  whatsapp       TEXT NOT NULL CHECK (length(whatsapp) BETWEEN 10 AND 15),
  estado         TEXT NOT NULL DEFAULT 'AGUARDANDO' CHECK (estado IN ('AGUARDANDO', 'PAGO', 'REVISAO_MANUAL', 'EXPIRADO')),
  motivo_revisao TEXT CHECK (motivo_revisao IS NULL OR length(motivo_revisao) <= 160),
  valor_pago_centavos INTEGER,
  convite_id     INTEGER REFERENCES convites_ativacao(id),
  criado_em      TEXT NOT NULL,
  expira_em      TEXT NOT NULL,
  pago_em        TEXT,
  CHECK ((estado = 'PAGO') = (convite_id IS NOT NULL)),
  CHECK (estado <> 'REVISAO_MANUAL' OR motivo_revisao IS NOT NULL)
);
CREATE INDEX ix_pedidos_estado ON pedidos_checkout (estado, expira_em);

-- Cada evento do banco só vale uma vez (webhook repetido não ativa nem cobra de novo).
CREATE TABLE eventos_pagamento (
  evento_id   TEXT PRIMARY KEY CHECK (length(evento_id) BETWEEN 4 AND 80),
  id_externo  TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL,
  recebido_em TEXT NOT NULL
);
