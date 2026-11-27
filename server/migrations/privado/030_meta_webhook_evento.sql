-- W3: quando o último evento VÁLIDO (assinatura conferida) chegou pelo webhook da Meta. Serve para a tela mostrar se os eventos
-- estão sendo recebidos. Só a data: nada do conteúdo do evento é guardado.
ALTER TABLE whatsapp_conexoes ADD COLUMN meta_ultimo_evento_em TEXT;
