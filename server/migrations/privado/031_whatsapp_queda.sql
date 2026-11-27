-- W6: quando a conexão CAIU (o WhatsApp desconectou sozinho). Serve para a tela dizer "Seu WhatsApp foi desconectado" só quando
-- é verdade: nunca na primeira conexão e nunca quando a própria pessoa desconecta. Ao conectar de novo, o registro some.
ALTER TABLE whatsapp_conexoes ADD COLUMN queda_em TEXT;
CREATE TRIGGER whatsapp_conectou_limpa_queda AFTER UPDATE OF estado ON whatsapp_conexoes
WHEN NEW.estado = 'CONECTADO'
BEGIN
  UPDATE whatsapp_conexoes SET queda_em = NULL WHERE owner_id = NEW.owner_id;
END;
