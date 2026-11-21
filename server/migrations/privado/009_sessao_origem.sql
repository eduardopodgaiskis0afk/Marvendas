-- Sessões abertas pela ponte do Super Admin ('ponte') são mais curtas que as de comprador: 2 h no máximo e 20 min sem
-- uso (acompanham a sessão do Super Admin). As de comprador ('normal') continuam como antes.
ALTER TABLE sessoes ADD COLUMN origem TEXT NOT NULL DEFAULT 'normal' CHECK (origem IN ('normal', 'ponte'));
ALTER TABLE sessoes ADD COLUMN ocioso_ate TEXT;
