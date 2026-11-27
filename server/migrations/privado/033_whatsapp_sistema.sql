-- O2: WhatsApp por QR Code pelo SERVIDOR DO SISTEMA (Evolution global configurada pelo Super ADM). O sistema cria a instância da
-- empresa sozinho; a empresa não informa endereço nem chave. Só ACRESCENTA: toda linha e coluna existente é copiada sem alteração.
--   - provedor ganha 'EVOLUTION_SISTEMA' (o modo "Evolution próprio da empresa" continua como 'EVOLUTION');
--   - sistema_instancia: nome da instância na Evolution (derivado da conta + sufixo aleatório; nunca o nome da empresa);
--   - sistema_estado: o último estado REAL visto (resposta da Evolution ou evento do webhook);
--   - sistema_webhook_hash: hash do segredo que a Evolution manda no CABEÇALHO de cada evento (o segredo em si não fica aqui);
--   - o TOKEN da instância fica no COFRE (tipo evolution_sistema_token), nunca nesta tabela. Esse tipo é do sistema: não aparece
--     nem pode ser gravado pelas rotas do cofre da empresa.
CREATE TABLE whatsapp_conexoes_nova (
  owner_id              INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  provedor              TEXT NOT NULL DEFAULT 'MOCK' CHECK (provedor IN ('MOCK', 'EVOLUTION', 'META_CLOUD', 'EVOLUTION_SISTEMA')),
  estado                TEXT NOT NULL DEFAULT 'DESCONECTADO' CHECK (estado IN ('DESCONECTADO', 'CONECTADO')),
  numero                TEXT CHECK (numero IS NULL OR numero GLOB '+[0-9]*'),
  ligado                INTEGER NOT NULL DEFAULT 0 CHECK (ligado IN (0, 1)),
  ciencia_versao        INTEGER,
  ciencia_hash          TEXT CHECK (ciencia_hash IS NULL OR length(ciencia_hash) = 64),
  ciencia_usuario_id    INTEGER,
  ciencia_em            TEXT,
  atualizado_em         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  evolution_url         TEXT CHECK (evolution_url IS NULL OR length(evolution_url) BETWEEN 8 AND 300),
  evolution_instancia   TEXT CHECK (evolution_instancia IS NULL OR (length(evolution_instancia) BETWEEN 1 AND 80 AND evolution_instancia NOT GLOB '*[^A-Za-z0-9_-]*')),
  webhook_hash          TEXT CHECK (webhook_hash IS NULL OR length(webhook_hash) = 64),
  meta_phone_number_id  TEXT CHECK (meta_phone_number_id IS NULL OR (length(meta_phone_number_id) BETWEEN 5 AND 30 AND meta_phone_number_id NOT GLOB '*[^0-9]*')),
  meta_waba_id          TEXT CHECK (meta_waba_id IS NULL OR (length(meta_waba_id) BETWEEN 5 AND 30 AND meta_waba_id NOT GLOB '*[^0-9]*')),
  meta_webhook_hash     TEXT CHECK (meta_webhook_hash IS NULL OR length(meta_webhook_hash) = 64),
  meta_validada_em      TEXT,
  meta_ultimo_evento_em TEXT,
  queda_em              TEXT,
  sistema_instancia     TEXT CHECK (sistema_instancia IS NULL OR (length(sistema_instancia) BETWEEN 8 AND 40 AND sistema_instancia NOT GLOB '*[^a-z0-9-]*')),
  sistema_estado        TEXT CHECK (sistema_estado IS NULL OR sistema_estado IN ('CRIANDO', 'CRIADA', 'AGUARDANDO_LEITURA', 'CONECTANDO', 'CONECTADO', 'DESCONECTADO', 'RECUSADO', 'ERRO')),
  sistema_detalhe       TEXT CHECK (sistema_detalhe IS NULL OR length(sistema_detalhe) <= 160),
  sistema_webhook_hash  TEXT CHECK (sistema_webhook_hash IS NULL OR length(sistema_webhook_hash) = 64),
  sistema_estado_em     TEXT,
  CHECK (ligado = 0 OR estado = 'CONECTADO'),
  CHECK ((ciencia_versao IS NULL) = (ciencia_hash IS NULL) AND (ciencia_hash IS NULL) = (ciencia_em IS NULL)),
  CHECK ((sistema_instancia IS NULL) = (sistema_estado IS NULL) AND (sistema_instancia IS NULL) = (sistema_webhook_hash IS NULL))
);
INSERT INTO whatsapp_conexoes_nova (owner_id, provedor, estado, numero, ligado, ciencia_versao, ciencia_hash, ciencia_usuario_id, ciencia_em,
                                    atualizado_em, evolution_url, evolution_instancia, webhook_hash, meta_phone_number_id, meta_waba_id,
                                    meta_webhook_hash, meta_validada_em, meta_ultimo_evento_em, queda_em)
  SELECT owner_id, provedor, estado, numero, ligado, ciencia_versao, ciencia_hash, ciencia_usuario_id, ciencia_em,
         atualizado_em, evolution_url, evolution_instancia, webhook_hash, meta_phone_number_id, meta_waba_id,
         meta_webhook_hash, meta_validada_em, meta_ultimo_evento_em, queda_em FROM whatsapp_conexoes;
DROP TABLE whatsapp_conexoes;
ALTER TABLE whatsapp_conexoes_nova RENAME TO whatsapp_conexoes;
CREATE UNIQUE INDEX uq_whatsapp_webhook_hash ON whatsapp_conexoes (webhook_hash) WHERE webhook_hash IS NOT NULL;
CREATE UNIQUE INDEX uq_whatsapp_meta_webhook_hash ON whatsapp_conexoes (meta_webhook_hash) WHERE meta_webhook_hash IS NOT NULL;
CREATE UNIQUE INDEX uq_whatsapp_sistema_instancia ON whatsapp_conexoes (sistema_instancia) WHERE sistema_instancia IS NOT NULL;
CREATE TRIGGER whatsapp_conectou_limpa_queda AFTER UPDATE OF estado ON whatsapp_conexoes
WHEN NEW.estado = 'CONECTADO'
BEGIN
  UPDATE whatsapp_conexoes SET queda_em = NULL WHERE owner_id = NEW.owner_id;
END;

-- Cofre: um tipo novo, do SISTEMA (token da instância criada pelo sistema). As credenciais gravadas são copiadas sem alteração.
CREATE TABLE cofre_credenciais_nova (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id        INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo            TEXT NOT NULL CHECK (tipo IN ('pagamento_token', 'pagamento_segredo_webhook', 'evolution_chave', 'meta_token', 'meta_segredo_app', 'evolution_sistema_token')),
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
