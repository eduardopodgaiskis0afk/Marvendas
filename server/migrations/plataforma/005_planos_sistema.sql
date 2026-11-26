-- plataforma.db: planos do SISTEMA (o que o Super ADM vende aos revendedores) e vitrine pública (T15). Nada de cliente final:
-- só nome, preço, duração, limite e textos de venda. A vitrine mostra apenas planos ATIVOS marcados para a vitrine.
CREATE TABLE planos_sistema (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  nome           TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 2 AND 60),
  descricao      TEXT CHECK (descricao IS NULL OR length(descricao) <= 200),
  preco_centavos INTEGER NOT NULL CHECK (preco_centavos BETWEEN 0 AND 99999999),
  duracao_qtd    INTEGER NOT NULL CHECK (duracao_qtd BETWEEN 1 AND 3650),
  duracao_unidade TEXT NOT NULL CHECK (duracao_unidade IN ('DIAS', 'MESES')),
  limite_clientes INTEGER CHECK (limite_clientes IS NULL OR limite_clientes BETWEEN 0 AND 1000000),  -- NULL = sem limite
  funcionalidades TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(funcionalidades) AND json_type(funcionalidades) = 'array' AND json_array_length(funcionalidades) <= 8),
  ativo          INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  vitrine        INTEGER NOT NULL DEFAULT 1 CHECK (vitrine IN (0, 1)),
  ordem          INTEGER NOT NULL DEFAULT 0 CHECK (ordem BETWEEN 0 AND 999),
  versao         INTEGER NOT NULL DEFAULT 1 CHECK (versao >= 1),
  criado_em      TEXT NOT NULL,
  atualizado_em  TEXT NOT NULL,
  CHECK (duracao_unidade = 'DIAS' OR duracao_qtd <= 120)  -- até 10 anos em meses
);
CREATE UNIQUE INDEX uq_plano_sistema_nome ON planos_sistema (lower(trim(nome)));
CREATE INDEX idx_planos_vitrine ON planos_sistema (ordem, id) WHERE ativo = 1 AND vitrine = 1;
