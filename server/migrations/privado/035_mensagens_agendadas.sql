-- O6: histórico de envios, reprocessar falha e agendar envio manual. Só ACRESCENTA (nenhuma mensagem existente muda).
--   reprocessada_em: o admin pediu para tentar de novo um aviso AUTOMÁTICO que esgotou as tentativas. As falhas marcadas deixam de
--   contar no limite da régua (que volta a tentar na próxima passada, com TODAS as guardas). O histórico da falha fica.
ALTER TABLE mensagens_outbox ADD COLUMN reprocessada_em TEXT;

-- Envio manual AGENDADO para data e hora. O texto (escrito/revisado pelo admin) precisa existir até sair: fica CIFRADO e é apagado ao
-- enviar ou cancelar. Falha/bloqueio guardam o texto por pouco tempo (para "tentar de novo"); a limpeza apaga depois de 7 dias.
-- O resultado do envio vai para mensagens_outbox (outbox_id), como qualquer envio manual.
CREATE TABLE mensagens_agendadas (
  id                         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id                   INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  cliente_id                 INTEGER NOT NULL REFERENCES clientes(id),
  contratacao_id             INTEGER REFERENCES contratacoes(id),
  finalidade                 TEXT NOT NULL CHECK (length(finalidade) BETWEEN 3 AND 40),
  template_id                INTEGER,
  com_imagem                 INTEGER NOT NULL DEFAULT 0 CHECK (com_imagem IN (0, 1)),
  confirmar_sem_notificacao  INTEGER NOT NULL DEFAULT 0 CHECK (confirmar_sem_notificacao IN (0, 1)),
  texto_cifrado              TEXT,
  agendada_para              TEXT NOT NULL,
  estado                     TEXT NOT NULL CHECK (estado IN ('AGENDADA', 'PROCESSANDO', 'ENVIADA', 'FALHOU', 'BLOQUEADA', 'CANCELADA')),
  motivo                     TEXT CHECK (motivo IS NULL OR length(motivo) <= 60),
  outbox_id                  INTEGER REFERENCES mensagens_outbox(id),
  usuario_id                 INTEGER,
  criada_em                  TEXT NOT NULL,
  processada_em              TEXT,
  CHECK (estado NOT IN ('AGENDADA', 'PROCESSANDO') OR texto_cifrado IS NOT NULL),
  CHECK (estado NOT IN ('ENVIADA', 'CANCELADA') OR texto_cifrado IS NULL)
);
CREATE INDEX idx_agendadas_vencidas ON mensagens_agendadas (estado, agendada_para);
CREATE INDEX idx_agendadas_owner ON mensagens_agendadas (owner_id, id DESC);

CREATE TRIGGER agendada_empresa BEFORE INSERT ON mensagens_agendadas
WHEN NOT EXISTS (SELECT 1 FROM clientes WHERE id = NEW.cliente_id AND owner_id = NEW.owner_id)
  OR (NEW.contratacao_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND owner_id = NEW.owner_id AND cliente_id = NEW.cliente_id))
BEGIN SELECT RAISE(ABORT, 'mensagem fora da empresa'); END;
