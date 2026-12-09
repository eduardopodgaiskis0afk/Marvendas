-- Planos do sistema controlam a vitrine por inteiro: rótulo da cobrança junto ao preço ("/mês"), texto do botão e mensagem
-- opcional no fim do cartão. Só ACRESCENTA colunas; nenhum plano existente muda.
-- Excluir um plano é lógico (excluido_em): pedidos e renovações antigos continuam apontando para ele (histórico e chave
-- estrangeira), mas ele some do painel, da vitrine e do checkout, e o nome fica livre para um plano novo.
ALTER TABLE planos_sistema ADD COLUMN rotulo_cobranca TEXT CHECK (rotulo_cobranca IS NULL OR length(rotulo_cobranca) <= 20);
ALTER TABLE planos_sistema ADD COLUMN texto_botao TEXT CHECK (texto_botao IS NULL OR length(texto_botao) <= 40);
ALTER TABLE planos_sistema ADD COLUMN mensagem_adicional TEXT CHECK (mensagem_adicional IS NULL OR length(mensagem_adicional) <= 200);
ALTER TABLE planos_sistema ADD COLUMN excluido_em TEXT;
DROP INDEX uq_plano_sistema_nome;
CREATE UNIQUE INDEX uq_plano_sistema_nome ON planos_sistema (lower(trim(nome))) WHERE excluido_em IS NULL;
-- Plano excluído nunca volta a estar ativo nem na vitrine.
CREATE TRIGGER planos_sistema_excluido_inerte BEFORE UPDATE ON planos_sistema
WHEN OLD.excluido_em IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'plano excluido nao pode ser alterado'); END;
