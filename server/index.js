import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBanco } from './db.js';
import { criarApp } from './app.js';
import { criarCripto } from './lib/cripto.js';
import { carregarChaves } from './lib/chaves.js';
import { criarLogger } from './lib/logger.js';
import { criarEmailArquivo, criarEmailNulo, criarEmailSmtp } from './lib/email.js';
import { anonimizarExcluidosAntigos, protegerContatos } from './lib/protecao-dados.js';

// Configuração vem do ambiente (veja .env.example); valores padrão servem para dev
const PORTA = Number(process.env.PORT) || 3001;
const PRODUCAO = process.env.NODE_ENV === 'production';
const ORIGENS = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const PASTA = path.dirname(fileURLToPath(import.meta.url));
// Caminho absoluto: não depende de onde o processo foi iniciado
const CAMINHO_DB = path.resolve(PASTA, process.env.DB_PATH || 'recarga.db');
// Política de retenção: cliente excluído é anonimizado depois deste prazo (veja docs/privacidade.md)
const RETENCAO_EXCLUIDOS_DIAS = Number(process.env.RETENCAO_EXCLUIDOS_DIAS) || 30;

const logger = criarLogger();

// Endereço público do app (base dos links de redefinição de senha). Em produção é obrigatório e precisa ser https.
const APP_URL = process.env.APP_URL || 'http://localhost:5173';
if (PRODUCAO && !/^https:\/\/[^/\s]+/i.test(APP_URL)) {
  throw new Error('Em produção defina APP_URL com o endereço público em https (ex.: https://app.seudominio.com).');
}

// E-mail: SMTP (qualquer provedor) quando configurado; em dev, arquivos em server/.emails-dev; senão, nulo + aviso.
let email;
if (process.env.SMTP_URL) {
  email = criarEmailSmtp({ url: process.env.SMTP_URL, remetente: process.env.EMAIL_REMETENTE });
} else if (!PRODUCAO) {
  email = criarEmailArquivo({ pasta: path.join(PASTA, '.emails-dev'), producao: false });
} else {
  email = criarEmailNulo(logger);
  logger.warn('email_nao_configurado', { aviso: 'SMTP_URL ausente em produção: recuperação de senha não conseguirá enviar e-mails.' });
}

// Chave dos dados pessoais: sem ela em produção o servidor não sobe
const cripto = criarCripto(carregarChaves({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-dev'), logger }));

// Abre o banco e aplica as migrações pendentes (server/migrations/*.sql)
const db = abrirBanco(CAMINHO_DB);

// Antes de atender qualquer requisição: contatos antigos em claro são cifrados (e recifrados se a chave girou)
const protecao = protegerContatos(db, cripto);
if (protecao.cifrados || protecao.recifrados) logger.info('contatos_protegidos', protecao);

// Retenção: roda agora e uma vez por dia
const aplicarRetencao = () => {
  const n = anonimizarExcluidosAntigos(db, { dias: RETENCAO_EXCLUIDOS_DIAS });
  if (n) logger.info('retencao_anonimizacao', { clientes: n, dias: RETENCAO_EXCLUIDOS_DIAS });
};
aplicarRetencao();
setInterval(aplicarRetencao, 24 * 60 * 60 * 1000).unref();

// Atrás de proxy/hospedagem sem TRUST_PROXY, todo mundo parece vir do mesmo IP: o limite de tentativas de login
// seria compartilhado e um atacante poderia esgotá-lo para TODOS. Em produção, avise para não passar em silêncio.
if (PRODUCAO && process.env.TRUST_PROXY === undefined) {
  logger.warn('trust_proxy_nao_configurado', { aviso: 'TRUST_PROXY ausente em produção: se houver proxy/CDN à frente, defina o nº de proxies; se o servidor for exposto direto, ignore.' });
}

const { app } = criarApp({
  db,
  origens: ORIGENS,
  producao: PRODUCAO,
  cripto,
  logger,
  email,
  appUrl: APP_URL,
  cadastro: {
    // CADASTRO_ABERTO=true|false (padrão: aberto em dev, fechado em produção); CODIGO_CONVITE libera por convite
    aberto: process.env.CADASTRO_ABERTO === undefined ? undefined : process.env.CADASTRO_ABERTO === 'true',
    codigoConvite: process.env.CODIGO_CONVITE || undefined,
  },
  trustProxy: process.env.TRUST_PROXY === undefined ? undefined : Number(process.env.TRUST_PROXY),
});

app.listen(PORTA, () => console.log(`API rodando em http://localhost:${PORTA}`));
