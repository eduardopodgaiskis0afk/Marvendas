// Aviso obrigatório e tutorial da conexão alternativa por QR Code (W6). Sem React, para ser testado.
// Regras de redação: a conexão é apresentada como ALTERNATIVA e NÃO oficial; o risco aparece sempre; nada promete segurança total nem
// ausência de bloqueios; sem inventar menus do WhatsApp (manda procurar a opção e conferir a ajuda oficial do aplicativo).

export const TITULO_AVISO = 'ATENÇÃO — CONEXÃO ALTERNATIVA DO WHATSAPP';
export const TEXTO_CONFIRMACAO = 'Li, compreendi e estou ciente das características, limitações e riscos da conexão alternativa por QR Code.';

export const MENSAGEM_QUEDA = Object.freeze({
  titulo: 'Seu WhatsApp foi desconectado.',
  texto: 'A conexão pode ter sido interrompida por alterações na sessão, problemas de comunicação ou outros fatores. Para continuar utilizando os recursos de mensagens, será necessário reconectar sua conta.',
});

export const ETAPAS_QR = Object.freeze([
  {
    numero: 1, titulo: 'Entenda o método',
    paragrafos: [
      'Esta é uma conexão alternativa, não oficial da Meta: ela usa um provedor de integração (o Evolution, que você mesmo configura) para vincular o seu WhatsApp pela leitura de um QR Code, como no WhatsApp Web.',
      'É prática, mas pode se desconectar, pode exigir nova leitura do QR Code e está sujeita a restrições conforme as políticas do WhatsApp. Não há garantia de que a conta permanecerá conectada.',
    ],
  },
  {
    numero: 2, titulo: 'Preparar o WhatsApp',
    paragrafos: [
      'No celular do número da empresa, abra o WhatsApp e procure a opção de vincular um aparelho (geralmente chamada “Aparelhos conectados”), nas configurações ou no menu do aplicativo.',
      'O caminho exato muda conforme a versão do aplicativo. Se a sua tela for diferente, procure pela palavra “conectados” ou consulte a ajuda oficial do WhatsApp, em vez de seguir um caminho que não aparece no seu celular.',
    ],
  },
  {
    numero: 3, titulo: 'Solicitar o QR Code',
    paragrafos: [
      'Ao clicar no botão, o sistema pede o QR Code ao seu provedor de verdade. Ele não é fictício: se o provedor não responder, você verá o erro em vez de um QR de mentira.',
    ],
    acao: 'gerar',
  },
  {
    numero: 4, titulo: 'Escanear o QR Code',
    paragrafos: [
      'No celular, escolha vincular um aparelho e aponte a câmera para o QR Code abaixo. Ele aparece só para você e não é guardado em lugar nenhum.',
      'O QR Code expira em cerca de 1 minuto. Se expirar, gere um novo.',
    ],
    acao: 'qr',
  },
  {
    numero: 5, titulo: 'Verificar conexão',
    paragrafos: [
      'Depois da leitura, o sistema consulta o provedor e mostra o estado real da conexão. Ele só aparece como “Conectado” quando o provedor confirma.',
    ],
    acao: 'estado',
  },
  {
    numero: 6, titulo: 'Testar envio',
    paragrafos: [
      'Com o WhatsApp conectado, ligue os envios e envie uma mensagem de teste. Ela vai sempre para o WhatsApp da empresa, informado em Configurações.',
    ],
    acao: 'teste',
  },
  {
    numero: 7, titulo: 'Reconectar em caso de desconexão',
    paragrafos: [
      'Se o WhatsApp se desconectar, a conta não aparece como conectada e nenhuma mensagem sai até você reconectar. Use o botão abaixo para pedir um novo QR Code ao provedor.',
    ],
    acao: 'reconectar',
  },
]);

const ESTADOS = Object.freeze({
  CONECTADO: { codigo: 'CONECTADO', titulo: 'Conectado', tom: 'sucesso' },
  AGUARDANDO: { codigo: 'AGUARDANDO', titulo: 'Aguardando conexão', tom: 'info' },
  QR_EXPIRADO: { codigo: 'QR_EXPIRADO', titulo: 'QR Code expirado', tom: 'alerta' },
  DESCONECTADO: { codigo: 'DESCONECTADO', titulo: 'Desconectado', tom: 'alerta' },
  FALHA: { codigo: 'FALHA', titulo: 'Falha na conexão', tom: 'erro' },
  ERRO_PROVEDOR: { codigo: 'ERRO_PROVEDOR', titulo: 'Erro do provedor', tom: 'erro' },
});

// O estado mostrado vem do estado REAL: só é "Conectado" se o provedor confirmou; erro tem prioridade sobre "aguardando".
export function estadoDaConexaoQr({ conectado = false, temQr = false, qrExpirou = false, erro = null } = {}) {
  if (conectado) return ESTADOS.CONECTADO;
  if (erro === 'provedor') return ESTADOS.ERRO_PROVEDOR;
  if (erro === 'falha') return ESTADOS.FALHA;
  if (qrExpirou) return ESTADOS.QR_EXPIRADO;
  if (temQr) return ESTADOS.AGUARDANDO;
  return ESTADOS.DESCONECTADO;
}

// Erro do servidor → falha de configuração ('falha') ou problema do provedor/rede ('provedor').
export function tipoDeErro(status, codigo) {
  if (status === 502) return 'provedor';
  return ['CHAVE', 'INSTANCIA', 'NAO_CONFIGURADO', 'SEM_CHAVE'].includes(codigo) ? 'falha' : 'provedor';
}
