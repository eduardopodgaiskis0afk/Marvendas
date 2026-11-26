-- U8: despesas gerais × vinculadas. Amplia as categorias (as 5 antigas continuam), acrescenta observação opcional e vínculo
-- opcional com cliente/serviço. Recria a tabela COPIANDO todas as linhas (inclusive as excluídas logicamente), sem alterar nenhum valor.
-- Despesa sem vínculo = "geral" da empresa; com vínculo = custo associado a cliente/serviço. Custos do plano NUNCA viram despesas.
CREATE TABLE despesas_nova (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  descricao      TEXT NOT NULL CHECK (length(trim(descricao)) BETWEEN 1 AND 120),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0 AND valor_centavos <= 1000000000),
  data           TEXT NOT NULL CHECK (data GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  categoria      TEXT NOT NULL CHECK (categoria IN ('servidor', 'marketing', 'taxas', 'pessoal', 'outros',
                                                    'energia', 'agua', 'internet', 'aluguel', 'manutencao', 'equipamentos', 'geral')),
  criada_em      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  excluida_em    TEXT,
  detalhes       TEXT CHECK (detalhes IS NULL OR length(detalhes) <= 300),
  cliente_id     INTEGER REFERENCES clientes(id) ON DELETE RESTRICT,
  contratacao_id INTEGER REFERENCES contratacoes(id) ON DELETE RESTRICT
);
INSERT INTO despesas_nova (id, owner_id, descricao, valor_centavos, data, categoria, criada_em, excluida_em)
  SELECT id, owner_id, descricao, valor_centavos, data, categoria, criada_em, excluida_em FROM despesas;
DROP TABLE despesas;
ALTER TABLE despesas_nova RENAME TO despesas;
CREATE INDEX idx_despesas_owner_data ON despesas (owner_id, data);
CREATE INDEX idx_despesas_cliente ON despesas (cliente_id) WHERE cliente_id IS NOT NULL;

-- o vínculo é sempre da MESMA empresa; o serviço tem de ser do cliente informado
CREATE TRIGGER despesas_vinculo_ins BEFORE INSERT ON despesas
WHEN NEW.cliente_id IS NOT NULL OR NEW.contratacao_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'vinculo fora da empresa')
    WHERE NEW.cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clientes WHERE id = NEW.cliente_id AND owner_id = NEW.owner_id);
  SELECT RAISE(ABORT, 'vinculo fora da empresa')
    WHERE NEW.contratacao_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND owner_id = NEW.owner_id);
  SELECT RAISE(ABORT, 'servico nao e do cliente')
    WHERE NEW.contratacao_id IS NOT NULL AND (NEW.cliente_id IS NULL OR NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND cliente_id = NEW.cliente_id));
END;

CREATE TRIGGER despesas_vinculo_upd BEFORE UPDATE OF owner_id, cliente_id, contratacao_id ON despesas
WHEN NEW.cliente_id IS NOT NULL OR NEW.contratacao_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'vinculo fora da empresa')
    WHERE NEW.cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clientes WHERE id = NEW.cliente_id AND owner_id = NEW.owner_id);
  SELECT RAISE(ABORT, 'vinculo fora da empresa')
    WHERE NEW.contratacao_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND owner_id = NEW.owner_id);
  SELECT RAISE(ABORT, 'servico nao e do cliente')
    WHERE NEW.contratacao_id IS NOT NULL AND (NEW.cliente_id IS NULL OR NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND cliente_id = NEW.cliente_id));
END;
