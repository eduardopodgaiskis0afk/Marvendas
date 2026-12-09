import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBancos, adotarBancoLegado } from './bancos.js';
import { bancoFalsoPermitido, caminhoLegado, diretorioDeDados, evolutionLocalPermitido, portaDe, simulacaoPagamentoPermitida, verificarAmbiente } from './config-processo.js';
import { criarApp } from './app.js';
import { carregarChavePonte, criarPonte } from './lib/ponte.js';
import { criarCripto } from './lib/cripto.js';
import { criarCofre, carregarChaveCofre } from './lib/cofre.js';
import { chavesDoSelo } from './lib/selo.js';
import { criarEvolutionGlobal, publicarChavePublica } from './lib/evolution-global.js';
import { reconciliarEspelhos } from './lib/contratacoes.js';
import { carregarChaves } from './lib/chaves.js';
import { criarLogger } from './lib/logger.js';
import crypto from 'node:crypto';
import { criarBancoFake } from './lib/bank/fake.js';
import { criarBancoMisticPay } from './lib/bank/misticpay.js';
import { criarEmailArquivo, criarEmailNulo, criarEmailSmtp } from './lib/email.js';
import { protegerContatos } from './lib/protecao-dados.js';
import { sincronizarContas } from './lib/plataforma.js';

// Processo api-app (compradores, vitrine, checkout, webhooks). Recebe as chaves de DADOS; nunca a do Super ADM.
verificarAmbiente('app');

// Configuração vem do ambiente (veja .env.example); valores padrão servem para dev
const PORTA = portaDe(process.env.PORT, 3001);
const PRODUCAO = process.env.NODE_ENV === 'production';
const ORIGENS = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
const PASTA = path.dirname(fileURLToPath(import.meta.url));
// Diretório dos 3 bancos (adm.db, plataforma.db, privado.db). Este processo NÃO abre o adm.db.
const DIR_DADOS = diretorioDeDados(PASTA);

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

// Quem já usava o app antes da T12 tinha um único arquivo (recarga.db): ele vira o privado.db (só renomeia)
const LEGADO = caminhoLegado(PASTA);
if (LEGADO && adotarBancoLegado({ dir: DIR_DADOS, legado: LEGADO })) {
  logger.info('banco_legado_adotado', { aviso: 'recarga.db passou a ser dados/privado.db' });
}

// Abre os bancos permitidos a este processo e aplica as migrações pendentes
const { privado: db, plataforma } = abrirBancos({ dir: DIR_DADOS, processo: 'app' });

// Antes de atender qualquer requisição: contatos antigos em claro são cifrados (e recifrados se a chave girou)
const protecao = protegerContatos(db, cripto);
const espelhos = reconciliarEspelhos(db);
if (espelhos.criados || espelhos.corrigidos) logger.info('contratacoes_reconciliadas', espelhos);
if (protecao.cifrados || protecao.recifrados) logger.info('contatos_protegidos', protecao);

// A plataforma passa a conhecer as contas que já existiam (ids preservados).
// Retenção e reconciliação periódica ficam no worker.
const contasNovas = sincronizarContas(plataforma, db);
if (contasNovas) logger.info('contas_sincronizadas', { contas: contasNovas });

// Atrás de proxy/hospedagem sem TRUST_PROXY, todo mundo parece vir do mesmo IP: o limite de tentativas de login
// seria compartilhado e um atacante poderia esgotá-lo para TODOS. Em produção, avise para não passar em silêncio.
if (PRODUCAO && process.env.TRUST_PROXY === undefined) {
  logger.warn('trust_proxy_nao_configurado', { aviso: 'TRUST_PROXY ausente em produção: se houver proxy/CDN à frente, defina o nº de proxies; se o servidor for exposto direto, ignore.' });
}

const chaveCofre = carregarChaveCofre({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-cofre-dev'), logger });
const cofre = criarCofre({ db, cripto: criarCripto(chaveCofre) });
// Chave PÚBLICA das integrações globais (O1): o Super ADM sela a API Key da Evolution com ela; só este processo e o worker abrem.
const selo = chavesDoSelo(chaveCofre.chave);
publicarChavePublica(plataforma, selo);
// O2: com a Evolution global configurada, as empresas conectam o WhatsApp por QR sem informar servidor nem chave.
const evolutionGlobal = criarEvolutionGlobal({ plataforma, selo, permitirLocal: evolutionLocalPermitido() });
const ponte = criarPonte({ chave: carregarChavePonte({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-ponte-dev'), logger }) });

// Banco de pagamento: até a integração com a API do banco existir, não há banco real. O banco FALSO (sem dinheiro) só sobe se for
// pedido explicitamente (BANCO_FAKE=true) e nunca em produção; sem ele a venda/renovação responde 503 (pagamento não configurado).
// Provedor REAL (MisticPay): ligado quando as duas credenciais existem no ambiente (nunca no código nem no front). O webhook só vai
// para a MisticPay se houver URL pública em https (MISTICPAY_WEBHOOK_URL, ou APP_URL + /api/checkout/webhook); sem ela, a confirmação
// vem da consulta autenticada que a tela de pagamento dispara enquanto o comprador espera.
const webhookMisticPay = process.env.MISTICPAY_WEBHOOK_URL || (APP_URL.startsWith('https://') ? `${APP_URL.replace(/\/+$/, '')}/api/checkout/webhook` : null);
const banco = process.env.MISTICPAY_CLIENT_ID && process.env.MISTICPAY_CLIENT_SECRET
  ? criarBancoMisticPay({ clientId: process.env.MISTICPAY_CLIENT_ID, clientSecret: process.env.MISTICPAY_CLIENT_SECRET, base: process.env.MISTICPAY_API_URL || undefined, webhookUrl: webhookMisticPay })
  : bancoFalsoPermitido()
    ? criarBancoFake({ segredo: process.env.WEBHOOK_SEGREDO || crypto.randomBytes(24).toString('hex') })
    : null;
logger.info('pagamento', { provedor: banco?.nome ?? 'nenhum', webhook: Boolean(banco?.nome === 'misticpay' && webhookMisticPay) });

const { app } = criarApp({
  banco,
  bancoSimulado: simulacaoPagamentoPermitida(),
  db,
  plataforma,
  origens: ORIGENS,
  producao: PRODUCAO,
  permitirEvolutionLocal: evolutionLocalPermitido(),
  cripto,
  cofre,
  evolutionGlobal,
  // endereço pelo qual a Evolution chama esta api (ex.: Evolution no Docker: http://host.docker.internal:3001). Padrão: APP_URL.
  webhookWhatsappBase: process.env.WHATSAPP_WEBHOOK_BASE || undefined,
  logger,
  email,
  appUrl: APP_URL,
  ponte,
  cadastro: {
    // CADASTRO_ABERTO=true|false (padrão: aberto em dev, fechado em produção); CODIGO_CONVITE libera por convite
    aberto: process.env.CADASTRO_ABERTO === undefined ? undefined : process.env.CADASTRO_ABERTO === 'true',
    codigoConvite: process.env.CODIGO_CONVITE || undefined,
  },
  trustProxy: process.env.TRUST_PROXY === undefined ? undefined : Number(process.env.TRUST_PROXY),
});

// HOST (opcional): endereço em que escuta. `npm run iniciar` usa 127.0.0.1 (só esta máquina). Sem HOST: o padrão do Node.
const aoSubir = () => console.log(`API rodando em http://localhost:${PORTA}${process.env.HOST ? ` (escutando em ${process.env.HOST})` : ""}`);
if (process.env.HOST) app.listen(PORTA, process.env.HOST, aoSubir); else app.listen(PORTA, aoSubir);
