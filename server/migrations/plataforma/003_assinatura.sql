-- plataforma.db: dados COMERCIAIS da assinatura que o Super ADM mantém (T19). São dados do contrato do revendedor com a
-- plataforma, nunca de clientes finais: plano do sistema, valor, validade, contato comercial. O e-mail de LOGIN do comprador
-- continua só no privado.db; aqui fica apenas um e-mail/WhatsApp de contato comercial, informado por quem vende ou pelo comprador.
ALTER TABLE contas ADD COLUMN plano_nome TEXT CHECK (plano_nome IS NULL OR length(trim(plano_nome)) BETWEEN 1 AND 60);
ALTER TABLE contas ADD COLUMN valor_centavos INTEGER CHECK (valor_centavos IS NULL OR valor_centavos BETWEEN 0 AND 99999999);
ALTER TABLE contas ADD COLUMN duracao_dias INTEGER CHECK (duracao_dias IS NULL OR duracao_dias BETWEEN 1 AND 3650);
ALTER TABLE contas ADD COLUMN vence_em TEXT CHECK (vence_em IS NULL OR vence_em GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
ALTER TABLE contas ADD COLUMN contato_whatsapp TEXT CHECK (contato_whatsapp IS NULL OR length(contato_whatsapp) BETWEEN 8 AND 20);
ALTER TABLE contas ADD COLUMN contato_email TEXT CHECK (contato_email IS NULL OR length(contato_email) BETWEEN 3 AND 254);
