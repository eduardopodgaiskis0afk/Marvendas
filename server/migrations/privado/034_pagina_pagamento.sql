-- O5: página de pagamento por cobrança (/p/:token) e Pix gerado na hora pelo banco DA EMPRESA (modo automático).
-- Só ACRESCENTA. Nenhuma cobrança existente muda.
--   link_hash / link_cifrado: o token do link é aleatório (256 bits). O banco guarda o HASH (para achar a cobrança) e o token CIFRADO
--   (para a mensagem seguinte usar o MESMO link). O token em claro não fica em lugar nenhum.
ALTER TABLE cobrancas ADD COLUMN link_hash TEXT CHECK (link_hash IS NULL OR length(link_hash) = 64);
ALTER TABLE cobrancas ADD COLUMN link_cifrado TEXT;
CREATE UNIQUE INDEX uq_cobranca_link ON cobrancas (link_hash) WHERE link_hash IS NOT NULL;

-- Cada Pix pedido ao banco para uma cobrança. No máximo UM vivo (CRIANDO ou ATIVO) por cobrança: dois cliques em "Gerar Pix" nunca
-- geram dois. `idempotencia` é a chave mandada ao banco: estável entre tentativas do MESMO pedido (resposta perdida = o banco
-- devolve o mesmo Pix, nunca outro). PAGO é marcado uma única vez (a baixa da cobrança depende disso).
CREATE TABLE pix_gerados (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  cobranca_id    INTEGER NOT NULL REFERENCES cobrancas(id),
  idempotencia   TEXT NOT NULL UNIQUE CHECK (length(idempotencia) BETWEEN 8 AND 64),
  estado         TEXT NOT NULL CHECK (estado IN ('CRIANDO', 'ATIVO', 'EXPIRADO', 'PAGO', 'FALHOU')),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
  txid           TEXT UNIQUE CHECK (txid IS NULL OR length(txid) BETWEEN 1 AND 100),
  copia_e_cola   TEXT CHECK (copia_e_cola IS NULL OR length(copia_e_cola) BETWEEN 10 AND 600),
  imagem_qr      TEXT CHECK (imagem_qr IS NULL OR (length(imagem_qr) <= 40000 AND imagem_qr GLOB 'data:image/png;base64,*')),
  expira_em      TEXT,
  criado_em      TEXT NOT NULL,
  pago_em        TEXT,
  valor_pago_centavos INTEGER,
  CHECK (estado NOT IN ('ATIVO', 'EXPIRADO', 'PAGO') OR (txid IS NOT NULL AND copia_e_cola IS NOT NULL AND expira_em IS NOT NULL)),
  CHECK (estado <> 'PAGO' OR pago_em IS NOT NULL)
);
CREATE UNIQUE INDEX uq_pix_vivo ON pix_gerados (cobranca_id) WHERE estado IN ('CRIANDO', 'ATIVO');
CREATE INDEX idx_pix_owner ON pix_gerados (owner_id, cobranca_id);
