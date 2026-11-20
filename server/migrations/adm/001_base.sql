-- adm.db: segurança do Super ADM. Só o processo api-adm abre este arquivo.
-- As tabelas de autenticação (senha, TOTP, chaves de resgate, sessões, eventos) entram na T13.
-- Esta migração existe para o banco nascer versionado (schema_migrations) e para o teste de barreira.
SELECT 1;
