-- T35a: fila de mensagens (outbox). Registra CADA tentativa de envio (manual hoje; régua automática na T35b) com o resultado.
-- Não guarda o TEXTO (só o hash): menos dado pessoal parado no banco. Destino nunca é gravado: vem sempre do cadastro do cliente.
CREATE TABLE mensagens_outbox (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id        INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  cliente_id      INTEGER NOT NULL REFERENCES clientes(id),
  contratacao_id  INTEGER REFERENCES contratacoes(id),
  cobranca_id     INTEGER REFERENCES cobrancas(id),
  tipo            TEXT NOT NULL CHECK (tipo IN ('MANUAL', 'COBRANCA', 'AVISO', 'CONFIRMACAO')),
  finalidade      TEXT NOT NULL CHECK (length(finalidade) BETWEEN 3 AND 40),
  template_id     INTEGER,
  template_versao INTEGER,
  hash_texto      TEXT CHECK (hash_texto IS NULL OR length(hash_texto) = 64),
  com_imagem      INTEGER NOT NULL DEFAULT 0 CHECK (com_imagem IN (0, 1)),
  imagem_enviada  INTEGER NOT NULL DEFAULT 0 CHECK (imagem_enviada IN (0, 1)),
  estado          TEXT NOT NULL CHECK (estado IN ('PENDENTE', 'ENVIADA', 'BLOQUEADA', 'FALHOU', 'CANCELADA_INTERRUPTOR')),
  motivo          TEXT CHECK (motivo IS NULL OR length(motivo) <= 60),
  usuario_id      INTEGER,
  criada_em       TEXT NOT NULL,
  enviada_em      TEXT,
  CHECK (estado <> 'ENVIADA' OR enviada_em IS NOT NULL)
);
CREATE INDEX idx_outbox_owner ON mensagens_outbox (owner_id, id DESC);
CREATE INDEX idx_outbox_cliente ON mensagens_outbox (cliente_id);
-- automáticas: no máximo UMA mensagem de cada tipo por cobrança (a manual pode repetir)
CREATE UNIQUE INDEX uq_outbox_cobranca_tipo ON mensagens_outbox (cobranca_id, tipo) WHERE cobranca_id IS NOT NULL AND tipo <> 'MANUAL';

-- Tudo da mesma empresa: cliente, serviço (e que o serviço seja DESSE cliente) e cobrança
CREATE TRIGGER outbox_empresa BEFORE INSERT ON mensagens_outbox
WHEN NOT EXISTS (SELECT 1 FROM clientes WHERE id = NEW.cliente_id AND owner_id = NEW.owner_id)
  OR (NEW.contratacao_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND owner_id = NEW.owner_id AND cliente_id = NEW.cliente_id))
  OR (NEW.cobranca_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cobrancas WHERE id = NEW.cobranca_id AND owner_id = NEW.owner_id AND cliente_id = NEW.cliente_id))
BEGIN SELECT RAISE(ABORT, 'mensagem fora da empresa'); END;

-- A caixa de simulação passa a saber de qual cliente é a mensagem (para apagar quando o cliente for anonimizado)
ALTER TABLE whatsapp_simulacao ADD COLUMN cliente_id INTEGER REFERENCES clientes(id);
CREATE INDEX idx_simulacao_cliente ON whatsapp_simulacao (cliente_id) WHERE cliente_id IS NOT NULL;
