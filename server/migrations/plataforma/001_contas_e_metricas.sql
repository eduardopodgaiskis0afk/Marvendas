-- plataforma.db: dados da PLATAFORMA que o Super ADM pode ver (metadados da assinatura e métricas agregadas).
-- Nada daqui contém dado privado de comprador: sem clientes, sem WhatsApp de cliente, sem credenciais.
-- Os ids de conta são NÚMEROS que apontam para o privado.db (SQLite não tem chave estrangeira entre arquivos;
-- a consistência é verificada pelo job de reconciliação).

CREATE TABLE contas (
  id        INTEGER PRIMARY KEY,   -- o mesmo id da conta no privado.db (admin dono = usuarios.id)
  nome      TEXT NOT NULL CHECK (length(trim(nome)) > 0),
  status    TEXT NOT NULL DEFAULT 'ATIVO' CHECK (status IN ('ATIVO', 'PENDENTE', 'TEMPORARIO', 'DESATIVADO')),
  origem    TEXT NOT NULL DEFAULT 'cadastro' CHECK (origem IN ('legado', 'cadastro', 'site', 'manual')),
  criada_em TEXT NOT NULL
);

-- Uso x limite ("5 / 10 em uso"). SÓ NÚMEROS: a única coluna de texto é o carimbo de data, travado por CHECK
-- para não aceitar texto livre. O limite real é imposto no privado.db; este contador é só exibição.
CREATE TABLE uso_conta (
  conta_id        INTEGER PRIMARY KEY,
  clientes_em_uso INTEGER NOT NULL DEFAULT 0 CHECK (clientes_em_uso >= 0),
  limite          INTEGER CHECK (limite IS NULL OR limite >= 0),
  atualizado_em   TEXT NOT NULL
    CHECK (atualizado_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z')
);

-- Checklist booleano de serviços ("WhatsApp: Conectado", "API de Pagamento: Configurada"). SÓ 0/1.
CREATE TABLE status_servicos (
  conta_id              INTEGER PRIMARY KEY,
  whatsapp_conectado    INTEGER NOT NULL DEFAULT 0 CHECK (whatsapp_conectado IN (0, 1)),
  pagamento_configurado INTEGER NOT NULL DEFAULT 0 CHECK (pagamento_configurado IN (0, 1)),
  atualizado_em         TEXT NOT NULL
    CHECK (atualizado_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z')
);
