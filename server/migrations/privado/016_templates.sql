-- T27: modelos de mensagem da empresa. Um por (empresa, finalidade, plano); plano vazio = vale para qualquer plano.
-- Os padrões do sistema ficam no código (lib/templates.js): nada a semear e nada que fique desatualizado no banco.
-- O texto é só o modelo com variáveis {nome}, {servico}, ...; dados de cliente nunca ficam aqui (a mensagem é montada no envio).
CREATE TABLE templates_mensagem (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id      INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  finalidade    TEXT NOT NULL CHECK (length(finalidade) BETWEEN 3 AND 40),
  produto_id    INTEGER REFERENCES produtos(id),
  conteudo      TEXT NOT NULL CHECK (length(trim(conteudo)) > 0 AND length(conteudo) <= 4096),
  com_imagem    INTEGER NOT NULL DEFAULT 0 CHECK (com_imagem IN (0, 1)),
  ativo         INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1)),
  versao        INTEGER NOT NULL DEFAULT 1 CHECK (versao >= 1),
  criado_em     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX uq_template_escopo ON templates_mensagem (owner_id, finalidade, COALESCE(produto_id, 0));

-- O plano do modelo é sempre da mesma empresa
CREATE TRIGGER templates_empresa_ins BEFORE INSERT ON templates_mensagem
WHEN NEW.produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM produtos WHERE id = NEW.produto_id AND owner_id = NEW.owner_id)
BEGIN SELECT RAISE(ABORT, 'template fora da empresa'); END;
CREATE TRIGGER templates_empresa_upd BEFORE UPDATE OF produto_id, owner_id ON templates_mensagem
WHEN NEW.owner_id <> OLD.owner_id OR (NEW.produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM produtos WHERE id = NEW.produto_id AND owner_id = NEW.owner_id))
BEGIN SELECT RAISE(ABORT, 'template fora da empresa'); END;
