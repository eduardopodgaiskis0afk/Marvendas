-- T29: notificações do painel. SÓ dados estruturados (JSON), nunca texto livre: o texto é montado na exibição, com o fuso da
-- empresa. O nome do cliente NÃO é copiado para cá: é lido do cadastro na exibição (anonimizar o cliente apaga o nome também aqui).
CREATE TABLE notificacoes_painel (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id    INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  tipo        TEXT NOT NULL CHECK (tipo IN ('RENOVACAO', 'PAGAMENTO_DIVERGENTE', 'PAGAMENTO_SEM_RENOVACAO')),
  cliente_id  INTEGER REFERENCES clientes(id),
  cobranca_id INTEGER REFERENCES cobrancas(id),
  dados       TEXT NOT NULL CHECK (json_valid(dados) AND json_type(dados) = 'object'),
  criada_em   TEXT NOT NULL,
  lida_em     TEXT
);
CREATE INDEX idx_notificacoes_owner ON notificacoes_painel (owner_id, id DESC);
CREATE INDEX idx_notificacoes_naolidas ON notificacoes_painel (owner_id) WHERE lida_em IS NULL;
-- no máximo UMA notificação de cada tipo por cobrança (pagamento repetido não duplica o aviso)
CREATE UNIQUE INDEX uq_notificacao_cobranca ON notificacoes_painel (owner_id, tipo, cobranca_id) WHERE cobranca_id IS NOT NULL;

CREATE TRIGGER notificacoes_empresa BEFORE INSERT ON notificacoes_painel
WHEN (NEW.cliente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clientes WHERE id = NEW.cliente_id AND owner_id = NEW.owner_id))
  OR (NEW.cobranca_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cobrancas WHERE id = NEW.cobranca_id AND owner_id = NEW.owner_id))
BEGIN SELECT RAISE(ABORT, 'notificacao fora da empresa'); END;
