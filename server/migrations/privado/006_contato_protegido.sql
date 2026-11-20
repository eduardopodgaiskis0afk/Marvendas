-- LGPD: o contato do cliente (telefone E.164 ou e-mail) passa a ser guardado CIFRADO (AES-256-GCM).
--   clientes.contato        = texto cifrado "v1.<kid>.<payload>" (ou NULL). Nunca mais em claro.
--   clientes.contato_hash   = HMAC-SHA256 do contato normalizado: busca/deduplicação sem expor o dado.
--   clientes.anonimizado_em = quando os dados pessoais foram apagados (direito de eliminação / retenção).
-- Quem cifra é a aplicação (a chave nunca fica no banco). Linhas antigas, ainda em claro, são cifradas
-- na inicialização (lib/protecao-dados.js). Enquanto isso, os triggers abaixo travam qualquer gravação
-- em claro, inclusive a de código futuro que esqueça de cifrar.

ALTER TABLE clientes ADD COLUMN contato_hash TEXT;
ALTER TABLE clientes ADD COLUMN anonimizado_em TEXT;

CREATE INDEX idx_clientes_contato_hash ON clientes(owner_id, contato_hash) WHERE contato_hash IS NOT NULL;

CREATE TRIGGER clientes_contato_cifrado_ins BEFORE INSERT ON clientes
WHEN NEW.contato IS NOT NULL AND NEW.contato NOT GLOB 'v1.*'
BEGIN
  SELECT RAISE(ABORT, 'contato deve ser gravado cifrado');
END;

CREATE TRIGGER clientes_contato_cifrado_upd BEFORE UPDATE ON clientes
WHEN NEW.contato IS NOT NULL AND NEW.contato NOT GLOB 'v1.*'
BEGIN
  SELECT RAISE(ABORT, 'contato deve ser gravado cifrado');
END;
