-- plataforma.db: textos PADRÃO de mensagem definidos pelo Super ADM (T21). Semeiam contas NOVAS (cópia no momento da criação);
-- contas existentes e personalizações nunca são sobrescritas. Só modelo com variáveis {nome}: nenhum dado de cliente.
-- Finalidade sem linha aqui usa o padrão que vem no código (lib/templates.js).
CREATE TABLE templates_sistema (
  finalidade    TEXT PRIMARY KEY CHECK (length(finalidade) BETWEEN 3 AND 40),
  conteudo      TEXT NOT NULL CHECK (length(trim(conteudo)) > 0 AND length(conteudo) <= 4096),
  versao        INTEGER NOT NULL DEFAULT 1 CHECK (versao >= 1),
  atualizado_em TEXT NOT NULL
);
