-- plataforma.db: configuração GLOBAL da Evolution API, definida pelo Super ADM (O1).
-- A API Key global NUNCA fica em claro: vai selada com a chave PÚBLICA da plataforma (lib/selo.js). O api-adm só sela; só o api-app e o
-- worker (que têm a CHAVE_COFRE) abrem. O endereço também vai DENTRO do selo: trocar só a coluna `url` (sem a chave) não redireciona a chave
-- para outro servidor — o app confere as duas e recusa se divergirem.

-- Chave PÚBLICA de integrações, publicada pelo api-app/worker ao iniciar. Pública de verdade (não é segredo).
CREATE TABLE chave_integracoes (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  publica      TEXT NOT NULL CHECK (length(publica) = 44),
  kid          TEXT NOT NULL CHECK (length(kid) = 8),
  publicada_em TEXT NOT NULL
);

CREATE TABLE evolution_global (
  id                    INTEGER PRIMARY KEY CHECK (id = 1),
  url                   TEXT NOT NULL CHECK (length(url) BETWEEN 8 AND 300),   -- exibição; a URL que vale é a do selo
  credencial_selada     TEXT NOT NULL CHECK (credencial_selada LIKE 'sx1.%' AND length(credencial_selada) <= 4000),
  versao                INTEGER NOT NULL CHECK (versao >= 1),                  -- sobe a cada gravação
  salva_em              TEXT NOT NULL,
  estado                TEXT NOT NULL DEFAULT 'AGUARDANDO_VERIFICACAO' CHECK (estado IN (
                          'AGUARDANDO_VERIFICACAO', 'OK', 'CREDENCIAL_RECUSADA', 'INDISPONIVEL', 'ENDERECO_RECUSADO', 'CHAVE_TROCADA', 'RESPOSTA_INESPERADA')),
  verificacao_pedida_em TEXT,
  verificada_em         TEXT,
  versao_verificada     INTEGER,
  detalhe               TEXT CHECK (detalhe IS NULL OR length(detalhe) <= 160)
);
