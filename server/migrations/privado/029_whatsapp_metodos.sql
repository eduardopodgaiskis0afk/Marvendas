-- W1: dois métodos de WhatsApp por empresa — QR Code (Evolution) e API oficial da Meta (Cloud API). Só ACRESCENTA: toda linha e
-- coluna existente é copiada sem alteração (provedor, estado, número, interruptor, ciência de risco, dados do Evolution).
-- `provedor` continua sendo o método ATIVO da empresa (só um por vez). A configuração do outro método permanece guardada, separada.
-- A ciência de risco existente vale para o método com risco de banimento (QR/Evolution); a Meta não usa essa ciência.
-- Segredos da Meta (token de acesso e segredo do app) ficam no COFRE (tipos meta_token e meta_segredo_app), nunca nestas tabelas.
CREATE TABLE whatsapp_conexoes_nova (
  owner_id             INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  provedor             TEXT NOT NULL DEFAULT 'MOCK' CHECK (provedor IN ('MOCK', 'EVOLUTION', 'META_CLOUD')),
  estado               TEXT NOT NULL DEFAULT 'DESCONECTADO' CHECK (estado IN ('DESCONECTADO', 'CONECTADO')),
  numero               TEXT CHECK (numero IS NULL OR numero GLOB '+[0-9]*'),
  ligado               INTEGER NOT NULL DEFAULT 0 CHECK (ligado IN (0, 1)),
  ciencia_versao       INTEGER,
  ciencia_hash         TEXT CHECK (ciencia_hash IS NULL OR length(ciencia_hash) = 64),
  ciencia_usuario_id   INTEGER,
  ciencia_em           TEXT,
  atualizado_em        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  evolution_url        TEXT CHECK (evolution_url IS NULL OR length(evolution_url) BETWEEN 8 AND 300),
  evolution_instancia  TEXT CHECK (evolution_instancia IS NULL OR (length(evolution_instancia) BETWEEN 1 AND 80 AND evolution_instancia NOT GLOB '*[^A-Za-z0-9_-]*')),
  webhook_hash         TEXT CHECK (webhook_hash IS NULL OR length(webhook_hash) = 64),
  -- API oficial da Meta: identificadores (não são segredo) e o hash do token do webhook (256 bits na URL; só o hash fica aqui)
  meta_phone_number_id TEXT CHECK (meta_phone_number_id IS NULL OR (length(meta_phone_number_id) BETWEEN 5 AND 30 AND meta_phone_number_id NOT GLOB '*[^0-9]*')),
  meta_waba_id         TEXT CHECK (meta_waba_id IS NULL OR (length(meta_waba_id) BETWEEN 5 AND 30 AND meta_waba_id NOT GLOB '*[^0-9]*')),
  meta_webhook_hash    TEXT CHECK (meta_webhook_hash IS NULL OR length(meta_webhook_hash) = 64),
  -- quando a credencial da Meta foi VALIDADA de verdade (teste real); sem isso o método não pode ser ativado
  meta_validada_em     TEXT,
  CHECK (ligado = 0 OR estado = 'CONECTADO'),
  CHECK ((ciencia_versao IS NULL) = (ciencia_hash IS NULL) AND (ciencia_hash IS NULL) = (ciencia_em IS NULL))
);
INSERT INTO whatsapp_conexoes_nova (owner_id, provedor, estado, numero, ligado, ciencia_versao, ciencia_hash, ciencia_usuario_id, ciencia_em,
                                    atualizado_em, evolution_url, evolution_instancia, webhook_hash)
  SELECT owner_id, provedor, estado, numero, ligado, ciencia_versao, ciencia_hash, ciencia_usuario_id, ciencia_em,
         atualizado_em, evolution_url, evolution_instancia, webhook_hash FROM whatsapp_conexoes;
DROP TABLE whatsapp_conexoes;
ALTER TABLE whatsapp_conexoes_nova RENAME TO whatsapp_conexoes;
CREATE UNIQUE INDEX uq_whatsapp_webhook_hash ON whatsapp_conexoes (webhook_hash) WHERE webhook_hash IS NOT NULL;
CREATE UNIQUE INDEX uq_whatsapp_meta_webhook_hash ON whatsapp_conexoes (meta_webhook_hash) WHERE meta_webhook_hash IS NOT NULL;

-- Cofre: dois tipos novos de segredo. As credenciais já gravadas (inclusive as revogadas) são copiadas sem alteração.
CREATE TABLE cofre_credenciais_nova (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id        INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo            TEXT NOT NULL CHECK (tipo IN ('pagamento_token', 'pagamento_segredo_webhook', 'evolution_chave', 'meta_token', 'meta_segredo_app')),
  segredo_cifrado TEXT,
  configurado_em  TEXT NOT NULL,
  testado_em      TEXT,
  teste_ok        INTEGER CHECK (teste_ok IN (0, 1)),
  revogado_em     TEXT,
  CHECK ((revogado_em IS NULL) = (segredo_cifrado IS NOT NULL))
);
INSERT INTO cofre_credenciais_nova (id, owner_id, tipo, segredo_cifrado, configurado_em, testado_em, teste_ok, revogado_em)
  SELECT id, owner_id, tipo, segredo_cifrado, configurado_em, testado_em, teste_ok, revogado_em FROM cofre_credenciais;
DROP TABLE cofre_credenciais;
ALTER TABLE cofre_credenciais_nova RENAME TO cofre_credenciais;
CREATE UNIQUE INDEX idx_cofre_ativa ON cofre_credenciais (owner_id, tipo) WHERE revogado_em IS NULL;
