-- O3: bloqueio emergencial do WhatsApp pela PLATAFORMA (Super ADM). Fica no plataforma.db porque o api-adm não tem acesso ao
-- privado.db: o api-app e o worker LEEM estas tabelas antes de qualquer envio. Nada de conteúdo de mensagem: só a conta, o motivo
-- escrito pelo Super ADM e as datas. Bloquear e desbloquear ficam no audit_log.
--   whatsapp_bloqueios: contas com o WhatsApp bloqueado (zero envios; o worker desconecta o número e registra aplicado_em).
--   whatsapp_pausa_global: chave GERAL de pausa (linha presente = nenhuma conta envia; ninguém é desconectado).
CREATE TABLE whatsapp_bloqueios (
  conta_id     INTEGER PRIMARY KEY,
  motivo       TEXT NOT NULL CHECK (length(trim(motivo)) BETWEEN 3 AND 200),
  bloqueado_em TEXT NOT NULL,
  aplicado_em  TEXT
);

CREATE TABLE whatsapp_pausa_global (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  motivo     TEXT NOT NULL CHECK (length(trim(motivo)) BETWEEN 3 AND 200),
  pausada_em TEXT NOT NULL
);
