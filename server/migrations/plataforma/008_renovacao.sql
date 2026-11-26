-- plataforma.db: renovação da assinatura pelo próprio comprador logado (T22). Cada pedido guarda um SNAPSHOT do plano (preço,
-- duração, limite) e a cobrança no banco. O comprador acompanha pela sessão (sem token). Só dados comerciais.
CREATE TABLE pedidos_renovacao (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  conta_id       INTEGER NOT NULL REFERENCES contas(id),
  id_externo     TEXT NOT NULL UNIQUE CHECK (length(id_externo) BETWEEN 8 AND 80),
  copia_e_cola   TEXT NOT NULL CHECK (length(copia_e_cola) BETWEEN 1 AND 500),
  plano_id       INTEGER REFERENCES planos_sistema(id),
  plano_nome     TEXT NOT NULL CHECK (length(trim(plano_nome)) BETWEEN 1 AND 60),
  preco_centavos INTEGER NOT NULL CHECK (preco_centavos BETWEEN 1 AND 99999999),
  duracao_dias   INTEGER NOT NULL CHECK (duracao_dias BETWEEN 1 AND 3650),
  limite_clientes INTEGER CHECK (limite_clientes IS NULL OR limite_clientes >= 0),
  estado         TEXT NOT NULL DEFAULT 'AGUARDANDO' CHECK (estado IN ('AGUARDANDO', 'PAGO', 'REVISAO_MANUAL', 'EXPIRADO')),
  motivo_revisao TEXT CHECK (motivo_revisao IS NULL OR length(motivo_revisao) <= 160),
  valor_pago_centavos INTEGER,
  vence_em_antes TEXT,
  vence_em_depois TEXT CHECK (vence_em_depois IS NULL OR vence_em_depois GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  criado_em      TEXT NOT NULL,
  expira_em      TEXT NOT NULL,
  pago_em        TEXT,
  CHECK ((estado = 'PAGO') = (pago_em IS NOT NULL AND vence_em_depois IS NOT NULL))
);
CREATE INDEX ix_renovacao_conta ON pedidos_renovacao (conta_id, estado, id);
-- uma renovação em aberto por conta e plano: duplo clique não cria outra cobrança
CREATE UNIQUE INDEX uq_renovacao_aberta ON pedidos_renovacao (conta_id, COALESCE(plano_id, 0)) WHERE estado = 'AGUARDANDO';
