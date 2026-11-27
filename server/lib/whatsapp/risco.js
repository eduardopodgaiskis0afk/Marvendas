import crypto from 'node:crypto';

// Aviso de risco de banimento. Só é exigido quando o PROVEDOR declara riscoBanimento. A ciência vale para ESTA versão e ESTE
// texto (hash): se o texto mudar, a ciência antiga deixa de valer e é preciso aceitar de novo.
export const RISCO_VERSAO = 2;
export const RISCO_TEXTO = [
  'Esta modalidade de conexão utiliza um método alternativo de integração por QR Code, que poderá depender de um provedor e de mecanismos de conexão diferentes da API oficial da Meta.',
  'Embora seja uma alternativa prática, ela poderá apresentar riscos, incluindo desconexões, instabilidade, alterações no funcionamento, limitações ou possíveis restrições da conta, dependendo do método utilizado e das políticas do WhatsApp.',
  'Não há garantia de que sua conta permanecerá conectada ou de que não sofrerá restrições. Caso ocorra uma desconexão, poderá ser necessário realizar uma nova conexão através do QR Code.',
  'O sistema aplica limites, intervalos entre envios e respeito a quem pede para sair, o que reduz o risco, mas não o elimina.',
  'Recomendamos que você avalie cuidadosamente os riscos e utilize a integração de maneira responsável, respeitando as políticas do WhatsApp e as regras de envio de mensagens.',
  'A API oficial da Meta continua sendo a opção preferencial para operações comerciais estruturadas, embora também esteja sujeita às suas políticas, requisitos, limitações e condições de utilização.',
].join('\n\n');
export const RISCO_HASH = crypto.createHash('sha256').update(`${RISCO_VERSAO}\n${RISCO_TEXTO}`).digest('hex');

export const cienciaVigente = (c) => c.ciencia_versao === RISCO_VERSAO && c.ciencia_hash === RISCO_HASH;
