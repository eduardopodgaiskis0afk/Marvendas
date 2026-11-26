-- T18: situação da assinatura e limite de clientes, aplicados DENTRO do privado.db (onde ficam os clientes), na própria
-- instrução que grava. A fonte é o plataforma.db (o Super ADM edita lá); esta linha é uma CÓPIA sincronizada pelo app e pelo
-- worker. Só status, data de fim do acesso temporário e um número: nada de dado de cliente.
CREATE TABLE assinatura_local (
  owner_id        INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  status          TEXT NOT NULL CHECK (status IN ('ATIVO', 'PENDENTE', 'TEMPORARIO', 'DESATIVADO')),
  temporario_ate  TEXT,
  limite          INTEGER CHECK (limite IS NULL OR limite >= 0),
  sincronizado_em TEXT NOT NULL
);

-- Assinatura sem acesso (pendente de pagamento ou desativada): ninguém cadastra cliente. Nada existente é apagado.
CREATE TRIGGER clientes_assinatura_ins BEFORE INSERT ON clientes
WHEN EXISTS (SELECT 1 FROM assinatura_local a WHERE a.owner_id = NEW.owner_id AND a.status IN ('PENDENTE', 'DESATIVADO'))
BEGIN SELECT RAISE(ABORT, 'assinatura inativa'); END;

-- Limite de clientes: a contagem e a gravação acontecem na MESMA instrução (o SQLite tem um único escritor por vez), então
-- 20 cadastros simultâneos com uma vaga sobrando resultam em exatamente 1 sucesso. Vale para cadastro, importação e restauração.
CREATE TRIGGER clientes_limite_ins BEFORE INSERT ON clientes
WHEN NEW.excluido_em IS NULL AND EXISTS (
  SELECT 1 FROM assinatura_local a
   WHERE a.owner_id = NEW.owner_id AND a.limite IS NOT NULL
     AND (SELECT COUNT(*) FROM clientes c WHERE c.owner_id = NEW.owner_id AND c.excluido_em IS NULL) >= a.limite)
BEGIN SELECT RAISE(ABORT, 'limite de clientes'); END;

CREATE TRIGGER clientes_limite_restaurar BEFORE UPDATE OF excluido_em ON clientes
WHEN OLD.excluido_em IS NOT NULL AND NEW.excluido_em IS NULL AND EXISTS (
  SELECT 1 FROM assinatura_local a
   WHERE a.owner_id = NEW.owner_id AND (a.status IN ('PENDENTE', 'DESATIVADO') OR (a.limite IS NOT NULL
     AND (SELECT COUNT(*) FROM clientes c WHERE c.owner_id = NEW.owner_id AND c.excluido_em IS NULL) >= a.limite)))
BEGIN SELECT RAISE(ABORT, 'limite de clientes'); END;
