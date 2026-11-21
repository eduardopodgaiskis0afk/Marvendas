-- T25: campos do cadastro essencial do cliente. Sem dados de acesso (o cliente final não tem login).
ALTER TABLE clientes ADD COLUMN notificacoes INTEGER NOT NULL DEFAULT 1 CHECK (notificacoes IN (0, 1));
ALTER TABLE clientes ADD COLUMN telas INTEGER CHECK (telas IS NULL OR telas BETWEEN 1 AND 99);
ALTER TABLE clientes ADD COLUMN notas TEXT CHECK (notas IS NULL OR length(notas) <= 500);
