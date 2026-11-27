// O6: rótulos do histórico de mensagens (sem React, para ser testado).
export const ETAPAS = Object.freeze({
  LIDA: { rotulo: 'Lida', tom: 'sucesso' },
  ENTREGUE: { rotulo: 'Entregue', tom: 'sucesso' },
  ACEITA: { rotulo: 'Aceita pelo WhatsApp', tom: 'primario' },
  PENDENTE: { rotulo: 'Saindo', tom: 'alerta' },
  FALHOU: { rotulo: 'Falhou', tom: 'perigo' },
  BLOQUEADA: { rotulo: 'Não enviada', tom: 'perigo' },
  CANCELADA: { rotulo: 'Cancelada', tom: 'neutro' },
});

const MOTIVOS = {
  PROVEDOR: 'O provedor de WhatsApp não conseguiu enviar.',
  DESLIGADO: 'Os envios estavam desligados.',
  DESCONECTADO: 'O WhatsApp estava desconectado.',
  SEM_CIENCIA: 'Faltava registrar a ciência do aviso de risco.',
  PAUSADO: 'A fila estava pausada por muitas falhas.',
  ASSINATURA_INATIVA: 'A assinatura da conta não estava ativa.',
  BLOQUEADO_PLATAFORMA: 'O WhatsApp da conta foi bloqueado pela plataforma.',
  PAUSA_GLOBAL: 'Os envios estavam pausados pela plataforma.',
  PROVEDOR_INDISPONIVEL: 'O WhatsApp da empresa não estava configurado.',
  SEM_WHATSAPP: 'O cliente não tem WhatsApp cadastrado.',
  OPT_OUT: 'O cliente pediu para não receber mensagens.',
  SEM_EMPRESA: 'Faltava o nome da empresa em Configurações.',
  SEM_NOTIFICACOES: 'O cliente está com as notificações desligadas.',
  CONFIRMAR_SEM_NOTIFICACAO: 'O cliente está com as notificações desligadas.',
  DUPLICADA: 'A mesma mensagem tinha acabado de sair para este cliente.',
  INTERRUPTOR: 'Cancelada porque os envios foram desligados.',
  EXPIRADA: 'Não saiu a tempo e expirou.',
  INCERTO: 'O sistema parou no meio do envio: confira com o cliente antes de tentar de novo.',
  TEXTO_ILEGIVEL: 'O texto agendado não pôde ser lido (chave do sistema trocada).',
  CLIENTE_REMOVIDO: 'O cliente foi removido.',
  CANCELADA_PELO_ADMIN: 'Cancelada por você.',
};

export const rotuloMotivo = (codigo) => MOTIVOS[codigo] ?? `Motivo: ${codigo}`;
