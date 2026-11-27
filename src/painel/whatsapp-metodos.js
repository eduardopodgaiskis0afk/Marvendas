// Os dois métodos de WhatsApp (W4): textos, tabela comparativa e regras de troca. Sem React, para ser testado.
// Regras de redação: a API oficial é a preferencial; o QR é uma alternativa NÃO oficial e os riscos aparecem sempre.
// Nenhum texto promete segurança total, ausência de bloqueios ou estabilidade garantida.

export const METODOS = Object.freeze({
  META_CLOUD: {
    id: 'META_CLOUD',
    titulo: 'WhatsApp API Oficial da Meta',
    subtitulo: 'WhatsApp Business Platform',
    selo: 'Integração oficial',
    preferencial: true,
    descricao: 'Conecte seu WhatsApp pela infraestrutura oficial do WhatsApp Business Platform. É a opção recomendada para empresas que querem uma integração empresarial, com suporte oficial, automações, webhooks e estrutura adequada para sistemas comerciais.',
    vantagens: [
      'Integração oficial da Meta.',
      'Maior adequação às políticas oficiais da plataforma.',
      'Estrutura voltada para utilização empresarial.',
      'Integração com mensagens automatizadas.',
      'Compatibilidade com webhooks.',
      'Gerenciamento de mensagens e eventos.',
      'Possibilidade de utilização em sistemas SaaS.',
      'Maior previsibilidade para uma operação comercial estruturada, respeitando as regras da plataforma.',
    ],
    limites: [
      'Pode exigir cadastro empresarial e configuração no Meta Business.',
      'Pode exigir validação ou verificação da empresa, conforme os requisitos aplicáveis.',
      'Pode exigir número de telefone elegível.',
      'Pode exigir criação ou configuração de conta WhatsApp Business.',
      'Pode exigir tokens, identificadores e permissões.',
      'Pode haver cobrança por mensagens, conforme as regras, categorias, países e condições comerciais vigentes da Meta.',
      'A configuração pode exigir etapas externas ao sistema.',
    ],
  },
  EVOLUTION: {
    id: 'EVOLUTION',
    titulo: 'Conexão alternativa por QR Code',
    subtitulo: 'Integração não oficial, via provedor',
    selo: 'Alternativa não oficial',
    preferencial: false,
    descricao: 'Conecte seu WhatsApp vinculando a conta por QR Code, por meio de um provedor que ofereça esse recurso. Pode ser mais prática para conectar, mas pode ter diferenças de estabilidade, disponibilidade e riscos em relação à integração oficial da Meta. Esta opção não é oficial da Meta.',
    vantagens: [
      'Conexão prática, quando suportada pelo provedor.',
      'Possibilidade de vincular a conta por QR Code.',
      'Configuração potencialmente mais simples.',
      'Mensagens manuais e automação, conforme os recursos do provedor.',
      'Menor complexidade inicial de configuração, quando aplicável.',
    ],
    limites: [
      'A conexão pode ser interrompida.',
      'O WhatsApp pode desconectar a sessão.',
      'Pode ser necessário ler o QR Code novamente.',
      'O provedor pode apresentar instabilidade.',
      'Os recursos dependem do provedor contratado.',
      'Soluções que usam mecanismos não oficiais podem estar sujeitas a restrições, mudanças técnicas ou bloqueios, conforme as políticas da plataforma.',
      'Não existe garantia absoluta de que a conta não sofrerá restrições ou desconexões.',
      'Use de forma responsável, respeitando as regras da plataforma e as pessoas que recebem as mensagens.',
    ],
  },
});

export const ordemDosMetodos = () => ['META_CLOUD', 'EVOLUTION'];

export const COMPARACAO = Object.freeze([
  { caracteristica: 'Tipo', meta: 'Oficial da Meta', qr: 'Depende do provedor' },
  { caracteristica: 'Conexão', meta: 'Configuração empresarial e credenciais', qr: 'QR Code, quando suportado' },
  { caracteristica: 'Facilidade inicial', meta: 'Pode exigir configuração técnica', qr: 'Geralmente mais simples' },
  { caracteristica: 'Custos', meta: 'Pode haver cobrança conforme as regras vigentes', qr: 'Depende do provedor' },
  { caracteristica: 'Estabilidade', meta: 'Estrutura oficial, sujeita a condições e limitações', qr: 'Pode depender da sessão e do provedor' },
  { caracteristica: 'Desconexão', meta: 'Sujeita a condições da integração', qr: 'Pode exigir nova leitura do QR Code' },
  { caracteristica: 'Risco de restrições', meta: 'Sujeita às políticas da Meta', qr: 'Pode ter riscos adicionais, conforme o método' },
  { caracteristica: 'Automação', meta: 'Conforme os recursos e regras oficiais', qr: 'Conforme os recursos e limitações do provedor' },
  { caracteristica: 'Recomendação', meta: 'Preferencial para operação comercial estruturada', qr: 'Alternativa prática, com riscos informados' },
]);

export const AVISO_COMPARACAO = 'Esta tabela não é garantia de estabilidade, segurança ou ausência de bloqueios em nenhum dos métodos: ambos estão sujeitos às políticas do WhatsApp.';

// { ativo, podeUsar, motivo } de um método, a partir do estado devolvido por GET /api/whatsapp.
// Só um método envia por vez: trocar exige o WhatsApp desconectado e os envios desligados (o servidor também confere).
// O2: o QR Code tem dois jeitos: pelo SERVIDOR DO SISTEMA (EVOLUTION_SISTEMA, padrão quando a plataforma configurou) ou pelo servidor
// Evolution PRÓPRIO da empresa (EVOLUTION, opção avançada). Os dois ficam no mesmo cartão (o de QR Code).
export const ehQr = (id) => id === 'EVOLUTION' || id === 'EVOLUTION_SISTEMA';
// Qual dos dois o cartão de QR Code oferece: o que está em uso; senão o do sistema, se disponível; senão o próprio.
export const qrPadrao = (e) => (ehQr(e.provedor?.id) ? e.provedor.id : e.sistema?.disponivel === true ? 'EVOLUTION_SISTEMA' : 'EVOLUTION');

export function situacaoDoMetodo(e, id) {
  if (e.provedor?.id === id) return { ativo: true, podeUsar: false, motivo: null };
  if (id === 'EVOLUTION_SISTEMA') {
    if (e.sistema?.disponivel !== true) return { ativo: false, podeUsar: false, motivo: 'O QR Code pelo servidor do sistema ainda não foi liberado pela plataforma.' };
    if (e.estado === 'CONECTADO' || e.ligado === true) return { ativo: false, podeUsar: false, motivo: 'Desconecte o WhatsApp e desligue os envios antes de trocar de método.' };
    return { ativo: false, podeUsar: true, motivo: null };
  }
  const disponivel = id === 'META_CLOUD' ? e.meta?.disponivel === true : e.evolution?.disponivel === true;
  if (!disponivel) return { ativo: false, podeUsar: false, motivo: 'Este método não está disponível neste servidor.' };
  if (e.estado === 'CONECTADO' || e.ligado === true) return { ativo: false, podeUsar: false, motivo: 'Desconecte o WhatsApp e desligue os envios antes de trocar de método.' };
  if (id === 'META_CLOUD') {
    if (!e.meta?.phoneNumberId || !e.meta?.credencialToken) return { ativo: false, podeUsar: false, motivo: 'Falta configurar a API oficial (número e token) e validar a conexão.' };
    if (!e.meta?.validadaEm) return { ativo: false, podeUsar: false, motivo: 'Falta validar a conexão com a Meta.' };
    return { ativo: false, podeUsar: true, motivo: null };
  }
  if (!e.evolution?.url || !e.evolution?.instancia || e.credencialEvolution !== true) return { ativo: false, podeUsar: false, motivo: 'Falta configurar o endereço, a instância e a chave do Evolution.' };
  return { ativo: false, podeUsar: true, motivo: null };
}

export function textoDaTroca(id) {
  const nome = id === 'META_CLOUD' ? 'a API oficial da Meta' : id === 'EVOLUTION_SISTEMA' ? 'a conexão por QR Code (servidor do sistema)' : id === 'EVOLUTION' ? 'a conexão por QR Code (seu próprio servidor Evolution)' : 'a conexão por QR Code';
  return `Você vai passar a enviar pelo método: ${nome}. Só um método envia por vez, então os envios deste método ficam desligados até você conectar e ligar. A configuração do método atual não é apagada: ela fica mantida e você pode voltar a ela depois. Pode ser necessário configurar ou validar novamente a conexão do novo método antes de ligar os envios.`;
}
