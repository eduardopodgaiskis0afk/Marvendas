-- plataforma.db: ciclo de vida da conta (4 situações com transições impostas PELO BANCO), conta de uso próprio e auditoria.

ALTER TABLE contas ADD COLUMN temporario_ate TEXT;
ALTER TABLE contas ADD COLUMN status_alterado_em TEXT;
-- Espelho de exibição. A designação AUTORITATIVA da conta de uso próprio mora no privado.db (que o processo do
-- Super ADM não alcança): quem manda na ponte de identidade é lá, nunca esta coluna. A reconciliação a realinha.
ALTER TABLE contas ADD COLUMN uso_proprio INTEGER NOT NULL DEFAULT 0 CHECK (uso_proprio IN (0, 1));
CREATE UNIQUE INDEX uq_contas_uso_proprio ON contas (uso_proprio) WHERE uso_proprio = 1;

-- Transições permitidas (a mesma tabela existe em lib/contas.js; um teste compara as duas nas 16 combinações):
--   PENDENTE   → ATIVO | TEMPORARIO | DESATIVADO
--   ATIVO      → DESATIVADO
--   TEMPORARIO → ATIVO | DESATIVADO
--   DESATIVADO → ATIVO | TEMPORARIO
CREATE TRIGGER contas_transicao BEFORE UPDATE OF status ON contas
WHEN NEW.status <> OLD.status AND NOT (
     (OLD.status = 'PENDENTE'   AND NEW.status IN ('ATIVO', 'TEMPORARIO', 'DESATIVADO'))
  OR (OLD.status = 'ATIVO'      AND NEW.status = 'DESATIVADO')
  OR (OLD.status = 'TEMPORARIO' AND NEW.status IN ('ATIVO', 'DESATIVADO'))
  OR (OLD.status = 'DESATIVADO' AND NEW.status IN ('ATIVO', 'TEMPORARIO'))
)
BEGIN SELECT RAISE(ABORT, 'transição de status inválida'); END;

-- TEMPORARIO sempre com data de fim; nos demais status a data não existe.
CREATE TRIGGER contas_temporario_upd BEFORE UPDATE ON contas
WHEN (NEW.status = 'TEMPORARIO') <> (NEW.temporario_ate IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'TEMPORARIO exige data de fim e só ele a tem'); END;
CREATE TRIGGER contas_temporario_ins BEFORE INSERT ON contas
WHEN (NEW.status = 'TEMPORARIO') <> (NEW.temporario_ate IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'TEMPORARIO exige data de fim e só ele a tem'); END;

-- A conta de uso próprio do dono da plataforma não pode ser desativada nem ficar provisória.
CREATE TRIGGER contas_uso_proprio_upd BEFORE UPDATE ON contas
WHEN NEW.uso_proprio = 1 AND NEW.status <> 'ATIVO'
BEGIN SELECT RAISE(ABORT, 'a conta de uso próprio é sempre ATIVA'); END;
CREATE TRIGGER contas_uso_proprio_ins BEFORE INSERT ON contas
WHEN NEW.uso_proprio = 1 AND NEW.status <> 'ATIVO'
BEGIN SELECT RAISE(ABORT, 'a conta de uso próprio é sempre ATIVA'); END;

-- Auditoria das ações sobre contas: SÓ ACRESCENTA. Sem dado de cliente final; detalhe curto.
CREATE TABLE audit_log (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  em       TEXT NOT NULL,
  ator     TEXT NOT NULL CHECK (ator IN ('super_adm', 'sistema')),
  acao     TEXT NOT NULL,
  conta_id INTEGER,
  detalhe  TEXT NOT NULL DEFAULT '' CHECK (length(detalhe) <= 200)
);
CREATE INDEX idx_audit_log_conta ON audit_log (conta_id, id);
CREATE TRIGGER audit_log_sem_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log é somente de acréscimo'); END;
CREATE TRIGGER audit_log_sem_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log é somente de acréscimo'); END;
