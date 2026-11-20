-- Bloqueio progressivo de login por conta. A chave é o SHA-256 do e-mail normalizado e vale
-- para qualquer e-mail, exista conta ou não: o comportamento é idêntico, então o bloqueio
-- não permite descobrir quais e-mails estão cadastrados. Persistido: sobrevive a reinício.
CREATE TABLE tentativas_login (
  chave         TEXT PRIMARY KEY,
  falhas        INTEGER NOT NULL CHECK (falhas >= 0),
  bloqueado_ate TEXT,
  atualizado_em TEXT NOT NULL
);
CREATE INDEX idx_tentativas_atualizado ON tentativas_login(atualizado_em);
