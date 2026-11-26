-- T36: saúde do WhatsApp da empresa (anti-bloqueio). Uma linha por empresa, só números e datas: ritmo (balde de fichas), rampa de
-- número novo, disjuntor (pausa automática por taxa de falha). Nada de texto de mensagem nem de contato.
CREATE TABLE whatsapp_saude (
  owner_id       INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  tokens         REAL NOT NULL DEFAULT 10 CHECK (tokens >= 0 AND tokens <= 10),   -- balde de fichas (capacidade 10)
  tokens_em      TEXT,
  rampa_nivel    INTEGER NOT NULL DEFAULT 0 CHECK (rampa_nivel BETWEEN 0 AND 40), -- limite diário = 20 × 1,3^nível
  rampa_em       TEXT,                                                            -- início do dia de rampa em curso
  pausado_em     TEXT,                                                            -- disjuntor aberto: ZERO envios até o admin retomar
  pausa_motivo   TEXT CHECK (pausa_motivo IS NULL OR length(pausa_motivo) <= 60),
  pausa_taxa     REAL,
  retomado_em    TEXT,
  base_outbox_id INTEGER NOT NULL DEFAULT 0,                                      -- depois de retomar, só conta o que vier depois
  CHECK ((pausado_em IS NULL) = (pausa_motivo IS NULL))
);

-- Opt-out permanente (resposta "PARAR" ou manual): quando e por qual caminho. O bloqueio em si é opt_out_whatsapp (já existia).
ALTER TABLE clientes ADD COLUMN opt_out_em TEXT;
ALTER TABLE clientes ADD COLUMN opt_out_origem TEXT CHECK (opt_out_origem IS NULL OR opt_out_origem IN ('RESPOSTA', 'MANUAL'));
