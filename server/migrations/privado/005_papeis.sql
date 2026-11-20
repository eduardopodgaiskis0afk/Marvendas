-- RBAC: cada usuário tem um papel e pertence a uma CONTA. A conta é o dono dos dados (owner_id das
-- tabelas produtos/clientes/cobrancas guarda o id do admin da conta).
--   admin    = dono da conta (conta_id = o próprio id). Quem se cadastra vira admin da sua conta.
--   operador = funcionário de um admin (conta_id = id do admin). Só pode o que permissoes.js liberar.
-- Usuários que já existiam viram admin da própria conta.

ALTER TABLE usuarios ADD COLUMN papel TEXT NOT NULL DEFAULT 'admin' CHECK (papel IN ('admin', 'operador'));
-- (SQLite exige default NULL para coluna nova com REFERENCES; as regras de preenchimento ficam nos triggers)
ALTER TABLE usuarios ADD COLUMN conta_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE;

UPDATE usuarios SET conta_id = id WHERE conta_id IS NULL;
CREATE INDEX idx_usuarios_conta ON usuarios(conta_id);

-- Admin novo: a conta é ele mesmo (feito no banco, atômico com o INSERT)
CREATE TRIGGER usuarios_admin_conta AFTER INSERT ON usuarios
WHEN NEW.papel = 'admin' AND NEW.conta_id IS NULL
BEGIN
  UPDATE usuarios SET conta_id = NEW.id WHERE id = NEW.id;
END;

-- Admin não pode ser criado já apontando para outra conta
CREATE TRIGGER usuarios_admin_sem_conta_alheia BEFORE INSERT ON usuarios
WHEN NEW.papel = 'admin' AND NEW.conta_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'admin cria a propria conta');
END;

-- Operador só existe dentro da conta de um admin (nunca de outro operador, nunca "solto")
CREATE TRIGGER usuarios_operador_valido BEFORE INSERT ON usuarios
WHEN NEW.papel = 'operador'
BEGIN
  SELECT RAISE(ABORT, 'operador precisa de uma conta admin')
  WHERE (SELECT papel FROM usuarios WHERE id = NEW.conta_id) IS NOT 'admin';
END;

-- Papel e conta são imutáveis: ninguém se promove a admin nem troca de conta por UPDATE
CREATE TRIGGER usuarios_papel_imutavel BEFORE UPDATE OF papel, conta_id ON usuarios
WHEN OLD.conta_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'papel e conta nao podem ser alterados');
END;
