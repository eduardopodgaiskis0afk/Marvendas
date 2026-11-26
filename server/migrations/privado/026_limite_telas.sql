-- U4: limite de telas definido no PLANO (produto). NULL = sem limite: nenhum plano existente muda. O servidor valida e explica;
-- estes gatilhos são a garantia do banco (mesmo SQL direto não passa do limite). A conferência só roda quando o cliente é criado
-- ou quando o valor de telas / o plano MUDAM: um cliente já cadastrado acima de um limite novo continua editável nos outros campos.
ALTER TABLE produtos ADD COLUMN limite_telas INTEGER CHECK (limite_telas IS NULL OR limite_telas BETWEEN 1 AND 99);

CREATE TRIGGER clientes_telas_limite_ins BEFORE INSERT ON clientes
WHEN NEW.telas IS NOT NULL AND EXISTS (SELECT 1 FROM produtos p WHERE p.id = NEW.produto_id AND p.limite_telas IS NOT NULL AND NEW.telas > p.limite_telas)
BEGIN SELECT RAISE(ABORT, 'telas acima do limite do plano'); END;

CREATE TRIGGER clientes_telas_limite_upd BEFORE UPDATE ON clientes
WHEN NEW.telas IS NOT NULL AND (OLD.telas IS NOT NEW.telas OR OLD.produto_id IS NOT NEW.produto_id)
  AND EXISTS (SELECT 1 FROM produtos p WHERE p.id = NEW.produto_id AND p.limite_telas IS NOT NULL AND NEW.telas > p.limite_telas)
BEGIN SELECT RAISE(ABORT, 'telas acima do limite do plano'); END;
