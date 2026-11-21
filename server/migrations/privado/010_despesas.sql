-- Despesas do comprador (lançamento mínimo). Alimentam o Resumo Financeiro e o Lucro Real do Dashboard.
-- Dinheiro em CENTAVOS (inteiro); data como 'YYYY-MM-DD' (dia de São Paulo, informado pelo usuário). Exclusão lógica.
CREATE TABLE despesas (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  descricao      TEXT NOT NULL CHECK (length(trim(descricao)) BETWEEN 1 AND 120),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0 AND valor_centavos <= 1000000000),
  data           TEXT NOT NULL CHECK (data GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  categoria      TEXT NOT NULL CHECK (categoria IN ('servidor', 'marketing', 'taxas', 'pessoal', 'outros')),
  criada_em      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  excluida_em    TEXT
);
CREATE INDEX idx_despesas_owner_data ON despesas (owner_id, data);
