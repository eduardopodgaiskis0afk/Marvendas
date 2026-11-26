-- S2: contratações. O PLANO (produtos) é só um MODELO; o serviço contratado por UM cliente tem as suas próprias regras
-- (valor, início, primeiro vencimento, recorrência, validade, avisos). Datas = calendário 'YYYY-MM-DD' no fuso da empresa;
-- dinheiro em centavos. Quem decide a cobrança e a régua é `proximo_vencimento`. O banco garante o que o código não pode
-- esquecer: empresa consistente (tenant), histórico que só acrescenta, cobrança PAGA imutável, uma cobrança viva por ciclo.

CREATE TABLE contratacoes (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id                INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  cliente_id              INTEGER NOT NULL REFERENCES clientes(id) ON DELETE RESTRICT,
  produto_id              INTEGER REFERENCES produtos(id) ON DELETE RESTRICT,   -- só a origem (modelo); pode ser nulo
  -- MANUAL = criada pelo admin; CLIENTE_LEGADO = espelho do cadastro simples "cliente + plano" (1 por cliente)
  origem                  TEXT NOT NULL DEFAULT 'MANUAL' CHECK (origem IN ('MANUAL', 'CLIENTE_LEGADO')),
  nome_servico            TEXT NOT NULL CHECK (length(trim(nome_servico)) BETWEEN 1 AND 80),
  valor_centavos          INTEGER NOT NULL CHECK (valor_centavos BETWEEN 0 AND 99999999),
  -- os 3 campos separados: começa a usar ≠ primeiro pagamento ≠ próxima data a cobrar
  inicio                  TEXT NOT NULL CHECK (inicio GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  validade_inicio         TEXT NOT NULL CHECK (validade_inicio GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  primeiro_vencimento     TEXT NOT NULL CHECK (primeiro_vencimento GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  proximo_vencimento      TEXT CHECK (proximo_vencimento IS NULL OR proximo_vencimento GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  modalidade              TEXT NOT NULL CHECK (modalidade IN ('DATA_FIXA_MENSAL', 'INTERVALO_DIAS', 'INTERVALO_MESES', 'UNICA', 'PERSONALIZADA')),
  dia_fixo                INTEGER CHECK (dia_fixo IS NULL OR dia_fixo BETWEEN 1 AND 31),
  intervalo               INTEGER CHECK (intervalo IS NULL OR intervalo BETWEEN 1 AND 3650),
  datas_personalizadas    TEXT CHECK (datas_personalizadas IS NULL OR CASE WHEN json_valid(datas_personalizadas) THEN json_type(datas_personalizadas) = 'array' ELSE 0 END),
  -- validade (quanto vale o acesso depois de pago) é independente do intervalo entre vencimentos
  validade_dias           INTEGER CHECK (validade_dias IS NULL OR validade_dias BETWEEN 1 AND 3650),
  periodo_inicial         TEXT NOT NULL DEFAULT 'INTEGRAL' CHECK (periodo_inicial IN ('INTEGRAL', 'PROPORCIONAL', 'CORTESIA')),
  valor_primeiro_centavos INTEGER CHECK (valor_primeiro_centavos IS NULL OR valor_primeiro_centavos BETWEEN 0 AND 99999999),
  politica_atraso         TEXT NOT NULL DEFAULT 'MANTER_CALENDARIO' CHECK (politica_atraso IN ('MANTER_CALENDARIO', 'RECOMECAR_NO_PAGAMENTO')),
  aviso_antes             TEXT NOT NULL DEFAULT '[3,1]' CHECK (CASE WHEN json_valid(aviso_antes) THEN json_type(aviso_antes) = 'array' ELSE 0 END),
  aviso_no_vencimento     INTEGER NOT NULL DEFAULT 1 CHECK (aviso_no_vencimento IN (0, 1)),
  aviso_apos              TEXT NOT NULL DEFAULT '[1,3,7]' CHECK (CASE WHEN json_valid(aviso_apos) THEN json_type(aviso_apos) = 'array' ELSE 0 END),
  status                  TEXT NOT NULL DEFAULT 'ATIVA' CHECK (status IN ('AGENDADA', 'ATIVA', 'SUSPENSA', 'CANCELADA', 'ENCERRADA')),
  versao                  INTEGER NOT NULL DEFAULT 1,          -- compare-and-swap nas alterações
  criada_em               TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizada_em           TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (primeiro_vencimento >= inicio),
  CHECK (
    (modalidade = 'DATA_FIXA_MENSAL' AND dia_fixo IS NOT NULL)
    OR (modalidade = 'INTERVALO_DIAS' AND intervalo IS NOT NULL)
    OR (modalidade = 'INTERVALO_MESES' AND intervalo IS NOT NULL AND dia_fixo IS NOT NULL)
    OR modalidade = 'UNICA'
    OR (modalidade = 'PERSONALIZADA' AND datas_personalizadas IS NOT NULL)
  ),
  -- sem próximo vencimento só quando é pagamento único (inclui "sem vencimento") ou já acabou
  CHECK (proximo_vencimento IS NOT NULL OR modalidade = 'UNICA' OR status IN ('CANCELADA', 'ENCERRADA'))
);
CREATE INDEX idx_contratacoes_cliente ON contratacoes (owner_id, cliente_id);
CREATE INDEX idx_contratacoes_proximo ON contratacoes (owner_id, proximo_vencimento) WHERE status = 'ATIVA';
CREATE UNIQUE INDEX uq_contratacao_espelho ON contratacoes (cliente_id) WHERE origem = 'CLIENTE_LEGADO';

-- Histórico que só acrescenta (sem FK: sobrevive a qualquer limpeza; nunca guarda dado pessoal)
CREATE TABLE contratacao_historico (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id       INTEGER NOT NULL,
  contratacao_id INTEGER NOT NULL,
  usuario_id     INTEGER,
  em             TEXT NOT NULL,
  acao           TEXT NOT NULL CHECK (acao IN ('CRIADA', 'ALTERADA', 'SUSPENSA', 'REATIVADA', 'CANCELADA', 'ENCERRADA', 'RENOVADA', 'COBRANCA_GERADA', 'COBRANCA_SUBSTITUIDA', 'MIGRADA')),
  campo          TEXT,
  antes          TEXT,
  depois         TEXT,
  escopo         TEXT CHECK (escopo IS NULL OR escopo IN ('PROXIMA', 'FUTURAS')),
  motivo         TEXT CHECK (motivo IS NULL OR length(motivo) <= 200)
);
CREATE INDEX idx_contratacao_historico ON contratacao_historico (owner_id, contratacao_id, id);
CREATE TRIGGER contratacao_historico_sem_update BEFORE UPDATE ON contratacao_historico BEGIN SELECT RAISE(ABORT, 'contratacao_historico é append-only'); END;
CREATE TRIGGER contratacao_historico_sem_delete BEFORE DELETE ON contratacao_historico BEGIN SELECT RAISE(ABORT, 'contratacao_historico é append-only'); END;

-- O plano vira modelo: só padrões (nulos = "derive da validade", como era)
ALTER TABLE produtos ADD COLUMN modalidade_padrao TEXT CHECK (modalidade_padrao IS NULL OR modalidade_padrao IN ('DATA_FIXA_MENSAL', 'INTERVALO_DIAS', 'INTERVALO_MESES', 'UNICA', 'PERSONALIZADA'));
ALTER TABLE produtos ADD COLUMN dia_fixo_padrao INTEGER CHECK (dia_fixo_padrao IS NULL OR dia_fixo_padrao BETWEEN 1 AND 31);
ALTER TABLE produtos ADD COLUMN intervalo_padrao INTEGER CHECK (intervalo_padrao IS NULL OR intervalo_padrao BETWEEN 1 AND 3650);

-- Cobrança por ciclo. "SUBSTITUIDA" etc. são MOTIVOS de uma cobrança CANCELADA (sem recriar a tabela).
ALTER TABLE cobrancas ADD COLUMN contratacao_id INTEGER REFERENCES contratacoes(id) ON DELETE RESTRICT;
ALTER TABLE cobrancas ADD COLUMN periodo_inicio TEXT;
ALTER TABLE cobrancas ADD COLUMN periodo_fim TEXT;
ALTER TABLE cobrancas ADD COLUMN ciclo INTEGER;
ALTER TABLE cobrancas ADD COLUMN cancelada_motivo TEXT CHECK (cancelada_motivo IS NULL OR cancelada_motivo IN ('SUBSTITUIDA', 'SUSPENSAO', 'CANCELAMENTO_SERVICO', 'CLIENTE_REMOVIDO', 'MANUAL'));
ALTER TABLE cobrancas ADD COLUMN substituida_por INTEGER REFERENCES cobrancas(id);

-- ---------- migração do legado: 1 contratação por cliente com plano; nenhum vencimento muda ----------
WITH base AS (
  SELECT c.id AS cliente_id, c.owner_id, c.produto_id, c.vencimento, c.excluido_em,
         p.nome AS plano_nome, p.valor_centavos AS plano_valor, p.dias_validade,
         MIN(date(c.criado_em), COALESCE(c.vencimento, date(c.criado_em))) AS ini
    FROM clientes c JOIN produtos p ON p.id = c.produto_id AND p.owner_id = c.owner_id
)
INSERT INTO contratacoes (owner_id, cliente_id, produto_id, origem, nome_servico, valor_centavos, inicio, validade_inicio,
                          primeiro_vencimento, proximo_vencimento, modalidade, intervalo, validade_dias, politica_atraso, status)
SELECT owner_id, cliente_id, produto_id, 'CLIENTE_LEGADO', substr(trim(plano_nome), 1, 80), plano_valor, ini, ini,
       COALESCE(vencimento, ini), vencimento,
       CASE WHEN vencimento IS NULL OR dias_validade IS NULL THEN 'UNICA' ELSE 'INTERVALO_DIAS' END,
       CASE WHEN vencimento IS NULL OR dias_validade IS NULL THEN NULL ELSE dias_validade END,
       dias_validade,
       CASE WHEN vencimento IS NULL OR dias_validade IS NULL THEN 'MANTER_CALENDARIO' ELSE 'RECOMECAR_NO_PAGAMENTO' END,
       CASE WHEN excluido_em IS NOT NULL THEN 'CANCELADA' ELSE 'ATIVA' END
  FROM base;

INSERT INTO contratacao_historico (owner_id, contratacao_id, usuario_id, em, acao, motivo)
SELECT owner_id, id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'MIGRADA', 'Criada a partir do cadastro do cliente'
  FROM contratacoes;

-- cobranças antigas ganham o vínculo (só a primeira viva por cliente+vencimento, para o índice único não falhar em dado antigo)
UPDATE cobrancas
   SET contratacao_id = (SELECT k.id FROM contratacoes k WHERE k.cliente_id = cobrancas.cliente_id AND k.origem = 'CLIENTE_LEGADO')
 WHERE contratacao_id IS NULL
   AND (estado NOT IN ('PENDENTE', 'PAGA', 'REVISAO_MANUAL')
        OR NOT EXISTS (SELECT 1 FROM cobrancas o
                        WHERE o.cliente_id = cobrancas.cliente_id AND o.vencimento_ref = cobrancas.vencimento_ref
                          AND o.estado IN ('PENDENTE', 'PAGA', 'REVISAO_MANUAL') AND o.id < cobrancas.id));

-- ---------- índices de cobrança: por ciclo da contratação (o antigo, por cliente, impediria dois serviços no mesmo dia) ----------
DROP INDEX uq_cobranca_aberta;
CREATE UNIQUE INDEX uq_cobranca_aberta_legado ON cobrancas (cliente_id, vencimento_ref)
  WHERE contratacao_id IS NULL AND estado IN ('PENDENTE', 'REVISAO_MANUAL');
CREATE UNIQUE INDEX uq_cobranca_ciclo ON cobrancas (contratacao_id, vencimento_ref)
  WHERE contratacao_id IS NOT NULL AND estado IN ('PENDENTE', 'PAGA', 'REVISAO_MANUAL');
CREATE INDEX idx_cobrancas_contratacao ON cobrancas (contratacao_id);

-- ---------- gatilhos de integridade ----------
-- Empresa consistente: cliente e plano da contratação são da MESMA empresa; dono e cliente nunca mudam.
CREATE TRIGGER contratacoes_empresa_ins BEFORE INSERT ON contratacoes
WHEN NOT EXISTS (SELECT 1 FROM clientes WHERE id = NEW.cliente_id AND owner_id = NEW.owner_id)
  OR (NEW.produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM produtos WHERE id = NEW.produto_id AND owner_id = NEW.owner_id))
BEGIN SELECT RAISE(ABORT, 'contratacao fora da empresa'); END;

CREATE TRIGGER contratacoes_dono_imutavel BEFORE UPDATE OF owner_id, cliente_id ON contratacoes
WHEN NEW.owner_id IS NOT OLD.owner_id OR NEW.cliente_id IS NOT OLD.cliente_id
BEGIN SELECT RAISE(ABORT, 'owner_id e cliente_id da contratacao sao imutaveis'); END;

CREATE TRIGGER contratacoes_empresa_upd BEFORE UPDATE OF produto_id ON contratacoes
WHEN NEW.produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM produtos WHERE id = NEW.produto_id AND owner_id = NEW.owner_id)
BEGIN SELECT RAISE(ABORT, 'contratacao fora da empresa'); END;

-- Cobrança só liga a contratação da mesma empresa E do mesmo cliente
CREATE TRIGGER cobrancas_contratacao_ins BEFORE INSERT ON cobrancas
WHEN NEW.contratacao_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND owner_id = NEW.owner_id AND cliente_id = NEW.cliente_id)
BEGIN SELECT RAISE(ABORT, 'cobranca fora da contratacao'); END;

CREATE TRIGGER cobrancas_contratacao_upd BEFORE UPDATE OF contratacao_id ON cobrancas
WHEN NEW.contratacao_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM contratacoes WHERE id = NEW.contratacao_id AND owner_id = NEW.owner_id AND cliente_id = NEW.cliente_id)
BEGIN SELECT RAISE(ABORT, 'cobranca fora da contratacao'); END;

-- Cobrança PAGA é um fato financeiro: nada dela muda e ela não some
CREATE TRIGGER cobrancas_paga_imutavel BEFORE UPDATE ON cobrancas
WHEN OLD.estado = 'PAGA' AND (
     NEW.estado IS NOT OLD.estado OR NEW.valor_centavos IS NOT OLD.valor_centavos OR NEW.vencimento_ref IS NOT OLD.vencimento_ref
  OR NEW.pago_em IS NOT OLD.pago_em OR NEW.provider_txid IS NOT OLD.provider_txid OR NEW.owner_id IS NOT OLD.owner_id
  OR NEW.cliente_id IS NOT OLD.cliente_id OR NEW.produto_id IS NOT OLD.produto_id OR NEW.contratacao_id IS NOT OLD.contratacao_id
  OR NEW.periodo_inicio IS NOT OLD.periodo_inicio OR NEW.periodo_fim IS NOT OLD.periodo_fim OR NEW.ciclo IS NOT OLD.ciclo
  OR NEW.cancelada_motivo IS NOT OLD.cancelada_motivo OR NEW.substituida_por IS NOT OLD.substituida_por)
BEGIN SELECT RAISE(ABORT, 'cobranca PAGA e imutavel'); END;

CREATE TRIGGER cobrancas_paga_sem_delete BEFORE DELETE ON cobrancas
WHEN OLD.estado = 'PAGA'
BEGIN SELECT RAISE(ABORT, 'cobranca PAGA nao pode ser apagada'); END;

-- Remover o cliente cancela os serviços vivos dele (com histórico); os já encerrados ficam como estão
CREATE TRIGGER clientes_remocao_cancela_contratacoes AFTER UPDATE OF excluido_em ON clientes
WHEN NEW.excluido_em IS NOT NULL AND OLD.excluido_em IS NULL
BEGIN
  INSERT INTO contratacao_historico (owner_id, contratacao_id, usuario_id, em, acao, campo, antes, depois, motivo)
  SELECT owner_id, id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'CANCELADA', 'status', status, 'CANCELADA', 'Cliente removido'
    FROM contratacoes WHERE cliente_id = NEW.id AND status IN ('AGENDADA', 'ATIVA', 'SUSPENSA');
  UPDATE contratacoes SET status = 'CANCELADA', versao = versao + 1, atualizada_em = CURRENT_TIMESTAMP
   WHERE cliente_id = NEW.id AND status IN ('AGENDADA', 'ATIVA', 'SUSPENSA');
END;
