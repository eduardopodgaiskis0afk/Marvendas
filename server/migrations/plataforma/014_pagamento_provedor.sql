-- Pagamento por provedor real (MisticPay). Só ACRESCENTA colunas; nenhum pedido existente muda.
--   estado_provedor: o último estado que o PROVEDOR informou numa consulta autenticada (nunca o que veio no corpo de um webhook).
--                    Só "COMPLETO" vindo da consulta confirma o pagamento; FALHA/CANCELADO mostram "recusado" ao comprador.
--   consultado_em:   quando o servidor consultou o provedor pela última vez (limita a frequência das consultas).
--   idempotencia:    chave que a tela gera por tentativa de compra: o mesmo pedido reenviado (clique duplo, rede lenta) não gera
--                    uma segunda cobrança.
ALTER TABLE pedidos_checkout ADD COLUMN estado_provedor TEXT CHECK (estado_provedor IS NULL OR estado_provedor IN ('PENDENTE', 'COMPLETO', 'FALHA', 'CANCELADO', 'DEVOLVIDO', 'DEVOLVIDO_PARCIAL'));
ALTER TABLE pedidos_checkout ADD COLUMN consultado_em TEXT;
ALTER TABLE pedidos_checkout ADD COLUMN idempotencia TEXT CHECK (idempotencia IS NULL OR length(idempotencia) BETWEEN 16 AND 64);
CREATE UNIQUE INDEX uq_pedido_idempotencia ON pedidos_checkout (idempotencia) WHERE idempotencia IS NOT NULL;
ALTER TABLE pedidos_renovacao ADD COLUMN estado_provedor TEXT CHECK (estado_provedor IS NULL OR estado_provedor IN ('PENDENTE', 'COMPLETO', 'FALHA', 'CANCELADO', 'DEVOLVIDO', 'DEVOLVIDO_PARCIAL'));
