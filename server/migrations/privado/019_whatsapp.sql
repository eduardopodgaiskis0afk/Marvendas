-- T34: conexão de WhatsApp da empresa (uma por conta) e caixa de simulação. A credencial da instância fica no COFRE
-- (evolution_chave), nunca aqui. O QR de pareamento nunca é gravado: vive só na memória do processo, por pouco tempo.
CREATE TABLE whatsapp_conexoes (
  owner_id           INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  provedor           TEXT NOT NULL DEFAULT 'MOCK' CHECK (provedor IN ('MOCK', 'EVOLUTION')),
  estado             TEXT NOT NULL DEFAULT 'DESCONECTADO' CHECK (estado IN ('DESCONECTADO', 'CONECTADO')),
  numero             TEXT CHECK (numero IS NULL OR numero GLOB '+[0-9]*'),
  ligado             INTEGER NOT NULL DEFAULT 0 CHECK (ligado IN (0, 1)),
  -- ciência do aviso de risco: versão e hash do texto exibido, quem aceitou e quando
  ciencia_versao     INTEGER,
  ciencia_hash       TEXT CHECK (ciencia_hash IS NULL OR length(ciencia_hash) = 64),
  ciencia_usuario_id INTEGER,
  ciencia_em         TEXT,
  atualizado_em      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- o interruptor só pode estar LIGADO com o número conectado (garantia do banco, além da API)
  CHECK (ligado = 0 OR estado = 'CONECTADO'),
  CHECK ((ciencia_versao IS NULL) = (ciencia_hash IS NULL) AND (ciencia_hash IS NULL) = (ciencia_em IS NULL))
);

-- Caixa de simulação: o que o provedor de teste "enviou". Nenhuma mensagem real sai. Fica só com as últimas 200 por empresa.
CREATE TABLE whatsapp_simulacao (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo       TEXT NOT NULL CHECK (tipo IN ('TESTE', 'MANUAL', 'COBRANCA', 'CONFIRMACAO')),
  para       TEXT NOT NULL CHECK (length(para) BETWEEN 3 AND 30),
  texto      TEXT NOT NULL CHECK (length(texto) BETWEEN 1 AND 4096),
  com_imagem INTEGER NOT NULL DEFAULT 0 CHECK (com_imagem IN (0, 1)),
  criada_em  TEXT NOT NULL
);
CREATE INDEX idx_simulacao_owner ON whatsapp_simulacao (owner_id, id DESC);
