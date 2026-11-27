// Tutorial da API oficial da Meta (W5): textos, campos, resultados e progresso. Sem React, para ser testado.
// Regras de redação: só links oficiais (developers.facebook.com); sem inventar nomes de menu nem requisitos — onde a interface da Meta
// pode mudar, o texto manda conferir a documentação oficial vigente. Nada promete segurança total nem ausência de bloqueios.

export const LINKS_META = Object.freeze({
  plataforma: { rotulo: 'Abrir a plataforma de desenvolvedores da Meta', url: 'https://developers.facebook.com/' },
  precos: { rotulo: 'Ver os preços oficiais do WhatsApp Business Platform', url: 'https://developers.facebook.com/docs/whatsapp/pricing' },
});

export const ETAPAS_META = Object.freeze([
  {
    numero: 1, titulo: 'Entenda o que você precisa',
    paragrafos: [
      'Para conectar o WhatsApp pela API oficial, você vai configurar a sua conta empresarial na estrutura da Meta e depois trazer para este sistema as informações que ligam o seu número ao envio de mensagens.',
      'Os dados necessários podem variar conforme a configuração da Meta. Este tutorial lista os principais: token de acesso, identificador do número de telefone, identificador da conta WhatsApp Business, segredo do aplicativo e o endereço de eventos (webhook).',
      'Há também custos e regras da Meta: pode haver cobrança por mensagens, conforme categoria, país e condições vigentes. Confira os preços oficiais antes de usar em produção.',
    ],
    links: [LINKS_META.precos],
  },
  {
    numero: 2, titulo: 'Acessar a plataforma oficial',
    paragrafos: [
      'Acesse a plataforma de desenvolvedores da Meta com a conta que vai administrar o WhatsApp da empresa. Use sempre o endereço oficial abaixo; desconfie de qualquer outro site que peça seus dados da Meta.',
    ],
    links: [LINKS_META.plataforma],
  },
  {
    numero: 3, titulo: 'Criar ou configurar o aplicativo',
    paragrafos: [
      'Na plataforma de desenvolvedores, crie um aplicativo (ou use um que você já tenha) e adicione o produto WhatsApp, seguindo o passo a passo oficial vigente da Meta.',
      'Os menus e as etapas da Meta mudam com o tempo. Em vez de seguir uma lista fixa daqui, use a documentação oficial do WhatsApp Business Platform, no próprio site da Meta, que é sempre a versão atual.',
    ],
    links: [LINKS_META.plataforma],
  },
  {
    numero: 4, titulo: 'Configurar a conta WhatsApp Business',
    paragrafos: [
      'Localize ou configure os recursos que o WhatsApp Business Platform exige: a conta empresarial, a conta WhatsApp Business e um número de telefone elegível, conforme os requisitos que a Meta mostrar para a sua conta.',
      'Podem ser pedidas verificações da empresa ou outras etapas fora deste sistema. Cumpra apenas o que a Meta exigir na sua conta: este tutorial não cria requisitos além dos oficiais.',
    ],
  },
  {
    numero: 5, titulo: 'Obter os dados da integração',
    paragrafos: [
      'Reúna os dados abaixo no painel da Meta. Cada um tem a explicação de onde costuma ficar; se a tela da Meta estiver diferente, procure pelo nome do dado na documentação oficial.',
    ],
    mostrarCampos: true,
  },
  {
    numero: 6, titulo: 'Inserir as informações no sistema',
    paragrafos: [
      'Preencha os dados abaixo. Os identificadores ficam visíveis aqui. O token e o segredo do aplicativo são guardados cifrados e depois não podem ser vistos de novo, nem por você: só trocados ou removidos, sempre com a sua senha.',
    ],
    formulario: true,
  },
  {
    numero: 7, titulo: 'Configurar webhooks',
    paragrafos: [
      'Webhook é um endereço do nosso sistema que a Meta chama sozinha quando algo acontece: uma mensagem chegou, foi entregue ou foi lida. É assim que o sistema registra entregas, leituras e pedidos de cancelamento (como PARAR).',
      'No painel da Meta, na configuração de webhooks do produto WhatsApp, informe o endereço de retorno (Callback URL) e o token de verificação gerados abaixo, e assine o campo de mensagens. A Meta só consegue chamar um endereço https público na internet: em computador local isso não funciona.',
      'Para validar a assinatura dos eventos, o segredo do aplicativo precisa estar guardado na etapa 6. Eventos sem assinatura válida são descartados.',
    ],
    webhook: true,
  },
  {
    numero: 8, titulo: 'Testar a conexão',
    paragrafos: [
      'O teste faz uma consulta real à Meta com o seu token e o seu número. Só aparece “Conexão validada” se a Meta realmente aceitar; qualquer outro resultado é mostrado como falha, com o motivo.',
    ],
    teste: 'conexao',
  },
  {
    numero: 9, titulo: 'Testar envio de mensagem',
    paragrafos: [
      'O teste envia um modelo de mensagem de teste da própria Meta (hello_world) para o WhatsApp da empresa, informado em Configurações. O destino nunca é digitado aqui.',
      'Lembre das regras oficiais: o contato precisa ter dado consentimento para receber mensagens; texto livre só pode ser enviado até 24 horas depois de o cliente falar com a empresa; fora desse prazo a Meta exige modelos de mensagem aprovados. Em conta de teste, o destino também precisa estar na lista de números autorizados no painel da Meta.',
    ],
    teste: 'envio',
  },
  {
    numero: 10, titulo: 'Ativar a integração',
    paragrafos: [
      'Com a conexão validada, você pode escolher a API oficial como o método de envio. Só um método envia por vez, e as automações já configuradas (régua, templates, dias de aviso) continuam as mesmas.',
      'Depois de ativar, ligue os envios na chave “Envios”, no alto da página. Lembrete: avisos de vencimento enviados fora da janela de 24 horas dependem de modelos aprovados pela Meta, e esse envio por modelo ainda não está disponível neste sistema.',
    ],
    ativar: true,
  },
]);

export const CAMPOS_META = Object.freeze([
  { id: 'token', nome: 'Token de acesso', segredo: true,
    descricao: 'Chave que autoriza o sistema a enviar mensagens pelo seu número. É um segredo: trate como senha.',
    ondeObter: 'No painel da Meta, na área do produto WhatsApp do seu aplicativo. O token temporário de teste expira e serve só para testar; para uso contínuo a Meta orienta gerar um token permanente (por exemplo, por um usuário do sistema no Meta Business). Confira o procedimento atual na documentação oficial.' },
  { id: 'phoneNumberId', nome: 'Identificador do número de telefone (Phone Number ID)', segredo: false,
    descricao: 'Número de identificação do telefone na Meta (só dígitos). Não é o número de telefone em si.',
    ondeObter: 'Na configuração da API do produto WhatsApp, junto ao número de telefone que você vai usar. Procure por “Phone Number ID”.' },
  { id: 'wabaId', nome: 'Identificador da conta WhatsApp Business (WABA ID)', segredo: false,
    descricao: 'Identifica a sua conta WhatsApp Business na Meta (só dígitos). É opcional para o envio de mensagens, mas útil para conferência.',
    ondeObter: 'Na mesma área de configuração da API do produto WhatsApp. Procure por “WhatsApp Business Account ID”.' },
  { id: 'segredoApp', nome: 'Segredo do aplicativo (App Secret)', segredo: true,
    descricao: 'Usado só para conferir a assinatura dos eventos que a Meta envia ao webhook. É um segredo.',
    ondeObter: 'Nas configurações básicas do seu aplicativo no painel de desenvolvedores da Meta. Procure por “App Secret”.' },
  { id: 'webhook', nome: 'Endereço de eventos e token de verificação (webhook)', segredo: false,
    descricao: 'Gerados por este sistema na etapa 7. Você os cola na configuração de webhooks da Meta.',
    ondeObter: 'Aqui no sistema (etapa 7). Eles aparecem uma única vez; se perder, gere um novo e atualize na Meta.' },
]);

export const RESULTADO_VALIDACAO = Object.freeze({
  VALIDADA: { tom: 'sucesso', titulo: 'Conexão validada' },
  CREDENCIAL: { tom: 'erro', titulo: 'Erro de credencial' },
  CONFIGURACAO: { tom: 'erro', titulo: 'Erro de configuração' },
  NAO_CONFIGURADO: { tom: 'erro', titulo: 'Erro de configuração' },
  SEM_TOKEN: { tom: 'erro', titulo: 'Erro de credencial' },
  COMUNICACAO: { tom: 'alerta', titulo: 'Erro de comunicação' },
  OUTRO: { tom: 'alerta', titulo: 'Conexão não validada' },
});

// Etapas que o estado REAL do sistema comprova (a 9, teste de envio, só vale na sessão da tela).
export function etapasConcluidas(e) {
  const m = e.meta ?? {};
  const feitas = [];
  if (m.phoneNumberId && m.credencialToken) feitas.push(6);
  if (m.webhookConfigurado) feitas.push(7);
  if (m.validadaEm) feitas.push(8);
  if (e.provedor?.id === 'META_CLOUD') feitas.push(10);
  return feitas;
}
