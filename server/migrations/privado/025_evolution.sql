-- T37: Evolution real. A CHAVE da instância fica no cofre (evolution_chave); aqui só o endereço do servidor do comprador e o nome
-- da instância (não são segredo). O webhook usa um token de 256 bits na URL: só o HASH fica aqui.
ALTER TABLE whatsapp_conexoes ADD COLUMN evolution_url TEXT CHECK (evolution_url IS NULL OR length(evolution_url) BETWEEN 8 AND 300);
ALTER TABLE whatsapp_conexoes ADD COLUMN evolution_instancia TEXT CHECK (evolution_instancia IS NULL OR (length(evolution_instancia) BETWEEN 1 AND 80 AND evolution_instancia NOT GLOB '*[^A-Za-z0-9_-]*'));
ALTER TABLE whatsapp_conexoes ADD COLUMN webhook_hash TEXT CHECK (webhook_hash IS NULL OR length(webhook_hash) = 64);
CREATE UNIQUE INDEX uq_whatsapp_webhook_hash ON whatsapp_conexoes (webhook_hash) WHERE webhook_hash IS NOT NULL;

-- Resultado de cada mensagem no provedor: id da mensagem e quando foi entregue/lida (vem do webhook de status).
ALTER TABLE mensagens_outbox ADD COLUMN provedor_id TEXT CHECK (provedor_id IS NULL OR length(provedor_id) <= 100);
ALTER TABLE mensagens_outbox ADD COLUMN entregue_em TEXT;
ALTER TABLE mensagens_outbox ADD COLUMN lida_em TEXT;
CREATE INDEX idx_outbox_provedor ON mensagens_outbox (owner_id, provedor_id) WHERE provedor_id IS NOT NULL;
