import crypto from 'node:crypto';

// Aviso de risco de banimento. Só é exigido quando o PROVEDOR declara riscoBanimento. A ciência vale para ESTA versão e ESTE
// texto (hash): se o texto mudar, a ciência antiga deixa de valer e é preciso aceitar de novo.
export const RISCO_VERSAO = 1;
export const RISCO_TEXTO = [
  'Este provedor conecta o seu número de WhatsApp de forma NÃO oficial (leitura de QR, como no WhatsApp Web).',
  'O WhatsApp pode restringir ou banir permanentemente um número usado assim, principalmente com envios em massa, mensagens para quem não espera ou muitas denúncias.',
  'O sistema reduz o risco (limites, intervalos e respeito a quem pede para sair), mas não o elimina. Use um número que você aceite perder e envie só para clientes que conhecem a sua empresa.',
  'A alternativa sem esse risco é a API oficial do WhatsApp (Cloud API), com modelos aprovados pela Meta.',
].join('\n\n');
export const RISCO_HASH = crypto.createHash('sha256').update(`${RISCO_VERSAO}\n${RISCO_TEXTO}`).digest('hex');

export const cienciaVigente = (c) => c.ciencia_versao === RISCO_VERSAO && c.ciencia_hash === RISCO_HASH;
