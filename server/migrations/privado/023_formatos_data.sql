-- T21: novos formatos de data (com mês por extenso ou abreviado). O CHECK da coluna só aceitava 3 formatos e o SQLite não altera
-- CHECK: a tabela é recriada (mesmas colunas, índice e gatilhos). A lista válida é a de lib/formato-data.js; o servidor valida
-- antes e o banco confere de novo.
CREATE TABLE config_conta_nova (
  owner_id         INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  nome_empresa     TEXT CHECK (nome_empresa IS NULL OR length(trim(nome_empresa)) BETWEEN 1 AND 80),
  whatsapp_empresa TEXT CHECK (whatsapp_empresa IS NULL OR whatsapp_empresa GLOB '+[0-9]*'),
  formato_data     TEXT NOT NULL DEFAULT 'DD/MM/AAAA' CHECK (formato_data IN ('DD/MM/AAAA', 'DD-MM-AAAA', 'AAAA-MM-DD', 'DD/MMM/AAAA', 'DD mmm AAAA', 'DD de MMMM de AAAA')),
  fuso             TEXT NOT NULL DEFAULT 'America/Sao_Paulo' CHECK (length(fuso) BETWEEN 3 AND 60),
  metodo_pagamento TEXT NOT NULL DEFAULT 'MANUAL' CHECK (metodo_pagamento IN ('AUTOMATICO', 'MANUAL')),
  chave_pix        TEXT CHECK (chave_pix IS NULL OR length(chave_pix) BETWEEN 3 AND 77),
  webhook_token    TEXT NOT NULL CHECK (length(webhook_token) = 32),
  logo_claro_id    TEXT REFERENCES arquivos(id) ON DELETE SET NULL,
  logo_escuro_id   TEXT REFERENCES arquivos(id) ON DELETE SET NULL,
  favicon_id       TEXT REFERENCES arquivos(id) ON DELETE SET NULL,
  atualizado_em    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO config_conta_nova SELECT owner_id, nome_empresa, whatsapp_empresa, formato_data, fuso, metodo_pagamento, chave_pix, webhook_token, logo_claro_id, logo_escuro_id, favicon_id, atualizado_em FROM config_conta;
DROP TABLE config_conta;
ALTER TABLE config_conta_nova RENAME TO config_conta;
CREATE UNIQUE INDEX uq_config_webhook_token ON config_conta (webhook_token);

CREATE TRIGGER config_imagens_empresa_ins BEFORE INSERT ON config_conta
WHEN (NEW.logo_claro_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM arquivos WHERE id = NEW.logo_claro_id AND owner_id = NEW.owner_id))
  OR (NEW.logo_escuro_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM arquivos WHERE id = NEW.logo_escuro_id AND owner_id = NEW.owner_id))
  OR (NEW.favicon_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM arquivos WHERE id = NEW.favicon_id AND owner_id = NEW.owner_id))
BEGIN SELECT RAISE(ABORT, 'imagem fora da empresa'); END;
CREATE TRIGGER config_imagens_empresa_upd BEFORE UPDATE OF logo_claro_id, logo_escuro_id, favicon_id, owner_id ON config_conta
WHEN NEW.owner_id <> OLD.owner_id
  OR (NEW.logo_claro_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM arquivos WHERE id = NEW.logo_claro_id AND owner_id = NEW.owner_id))
  OR (NEW.logo_escuro_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM arquivos WHERE id = NEW.logo_escuro_id AND owner_id = NEW.owner_id))
  OR (NEW.favicon_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM arquivos WHERE id = NEW.favicon_id AND owner_id = NEW.owner_id))
BEGIN SELECT RAISE(ABORT, 'imagem fora da empresa'); END;
