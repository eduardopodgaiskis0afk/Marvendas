// Aviso entre telas para o sino atualizar já (renovar, registrar pagamento, marcar como lida).
export const EVENTO_NOTIFICACOES = 'notificacoes-mudou';
export const avisarNotificacoes = () => window.dispatchEvent(new Event(EVENTO_NOTIFICACOES));
