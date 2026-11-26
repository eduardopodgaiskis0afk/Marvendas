-- U7: custos do serviço (opcional) por plano. Dado ADMINISTRATIVO PRIVADO: só a API de planos, e só para quem tem permissão
-- financeira, os devolve; nada daqui entra em mensagem, link de pagamento ou tela de cliente final.
CREATE TABLE produto_custos (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  produto_id     INTEGER NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  nome           TEXT NOT NULL CHECK (length(trim(nome)) BETWEEN 1 AND 80),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos BETWEEN 0 AND 99999999),
  descricao      TEXT CHECK (descricao IS NULL OR length(descricao) <= 200),
  ordem          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_produto_custos ON produto_custos (produto_id, ordem, id);

-- o custo é sempre do plano da MESMA empresa
CREATE TRIGGER produto_custos_empresa BEFORE INSERT ON produto_custos
WHEN NOT EXISTS (SELECT 1 FROM produtos WHERE id = NEW.produto_id AND owner_id = NEW.owner_id)
BEGIN SELECT RAISE(ABORT, 'custo fora da empresa'); END;

-- Custo CONGELADO na cobrança no momento em que ela é PAGA (a venda): mudar os custos do plano depois não reescreve o passado.
-- Cobranças pagas antes desta migração ficam com 0 (não se inventa custo retroativo). Custos do plano NUNCA viram "despesas":
-- entram na apuração só por este valor.
ALTER TABLE cobrancas ADD COLUMN custo_centavos INTEGER NOT NULL DEFAULT 0 CHECK (custo_centavos >= 0);

CREATE TRIGGER cobrancas_custo_ao_pagar AFTER UPDATE OF estado ON cobrancas
WHEN NEW.estado = 'PAGA' AND OLD.estado <> 'PAGA'
BEGIN
  UPDATE cobrancas SET custo_centavos = COALESCE((SELECT SUM(c.valor_centavos) FROM produto_custos c WHERE c.produto_id = NEW.produto_id AND c.owner_id = NEW.owner_id), 0) WHERE id = NEW.id;
END;

CREATE TRIGGER cobrancas_custo_ao_inserir_paga AFTER INSERT ON cobrancas
WHEN NEW.estado = 'PAGA'
BEGIN
  UPDATE cobrancas SET custo_centavos = COALESCE((SELECT SUM(c.valor_centavos) FROM produto_custos c WHERE c.produto_id = NEW.produto_id AND c.owner_id = NEW.owner_id), 0) WHERE id = NEW.id;
END;
