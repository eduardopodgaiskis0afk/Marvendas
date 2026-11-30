-- Cobrança AGRUPADA: várias cobranças de serviços do MESMO cliente apresentadas juntas (um total, uma mensagem).
-- Só ACRESCENTA: nenhuma cobrança, serviço ou vencimento existente muda. Cada serviço mantém a SUA cobrança (valor, vencimento,
-- estado, histórico); o grupo apenas aponta para elas e guarda o retrato do que foi cobrado (nome e valor no momento).
--   - `operacao` é a chave de idempotência do pedido: o mesmo pedido repetido (duplo clique, resposta perdida) devolve o mesmo grupo.
--   - O estado do grupo NÃO é gravado: nasce das cobranças dos itens (paga quando todas pagas), então nunca fica fora de sincronia.
--   - `link_pagamento` fica vazio até existir integração bancária com cobrança agrupada (hoje só há link por cobrança individual).
CREATE TABLE cobrancas_agrupadas (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  cliente_id     INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
  operacao       TEXT NOT NULL CHECK (length(operacao) BETWEEN 8 AND 64),
  total_centavos INTEGER NOT NULL CHECK (total_centavos >= 0),
  -- regra explícita e única do vencimento do grupo: o MAIS PRÓXIMO entre os serviços incluídos (os de cada serviço não mudam)
  vencimento     TEXT NOT NULL CHECK (vencimento GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  link_pagamento TEXT CHECK (link_pagamento IS NULL OR length(link_pagamento) <= 500),
  usuario_id     INTEGER,
  criada_em      TEXT NOT NULL,
  UNIQUE (owner_id, operacao)
);
CREATE INDEX idx_cobr_agrup_cliente ON cobrancas_agrupadas (owner_id, cliente_id);

CREATE TABLE cobrancas_agrupadas_itens (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  grupo_id       INTEGER NOT NULL REFERENCES cobrancas_agrupadas(id) ON DELETE CASCADE,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  contratacao_id INTEGER NOT NULL REFERENCES contratacoes(id) ON DELETE RESTRICT,
  cobranca_id    INTEGER NOT NULL REFERENCES cobrancas(id) ON DELETE RESTRICT,
  nome_servico   TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos >= 0),
  vencimento_ref TEXT NOT NULL CHECK (vencimento_ref GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  UNIQUE (grupo_id, contratacao_id)
);
CREATE INDEX idx_cobr_agrup_item_cobranca ON cobrancas_agrupadas_itens (cobranca_id);

-- O retrato do grupo não se reescreve: os itens e o total só se acrescentam na criação.
CREATE TRIGGER cobr_agrup_itens_sem_update BEFORE UPDATE ON cobrancas_agrupadas_itens BEGIN SELECT RAISE(ABORT, 'itens da cobrança agrupada não mudam'); END;
CREATE TRIGGER cobr_agrup_sem_update BEFORE UPDATE OF owner_id, cliente_id, total_centavos, vencimento, operacao ON cobrancas_agrupadas BEGIN SELECT RAISE(ABORT, 'cobrança agrupada não muda'); END;
-- Cliente, serviço e cobrança de cada item precisam ser da MESMA empresa do grupo (nunca cruza empresas).
CREATE TRIGGER cobr_agrup_itens_empresa BEFORE INSERT ON cobrancas_agrupadas_itens
WHEN (SELECT owner_id FROM cobrancas_agrupadas WHERE id = NEW.grupo_id) IS NOT NEW.owner_id
  OR (SELECT owner_id FROM contratacoes WHERE id = NEW.contratacao_id) IS NOT NEW.owner_id
  OR (SELECT owner_id FROM cobrancas WHERE id = NEW.cobranca_id) IS NOT NEW.owner_id
  OR (SELECT cliente_id FROM contratacoes WHERE id = NEW.contratacao_id) IS NOT (SELECT cliente_id FROM cobrancas_agrupadas WHERE id = NEW.grupo_id)
BEGIN SELECT RAISE(ABORT, 'item de outra empresa ou de outro cliente'); END;
