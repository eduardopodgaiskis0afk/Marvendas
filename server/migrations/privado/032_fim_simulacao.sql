-- O4: o produto não tem mais simulação de WhatsApp. Conexões que estavam "conectadas" na simulação passam a DESCONECTADAS e
-- DESLIGADAS (sem número), para a tela nunca mostrar um status falso. As conexões reais (Evolution, API oficial) não mudam.
-- Nada é apagado: a escolha antiga (provedor) fica registrada e a conta aparece como "WhatsApp não configurado".
UPDATE whatsapp_conexoes SET ligado = 0 WHERE provedor = 'MOCK';
UPDATE whatsapp_conexoes SET estado = 'DESCONECTADO', numero = NULL WHERE provedor = 'MOCK';
