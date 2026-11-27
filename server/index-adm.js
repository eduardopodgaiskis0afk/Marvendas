import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBancos } from './bancos.js';
import { diretorioDeDados, evolutionLocalPermitido, portaDe, verificarAmbiente } from './config-processo.js';
import { criarAppAdm } from './app-adm.js';
import { criarLogger } from './lib/logger.js';
import { carregarChavePonte, criarPonte } from './lib/ponte.js';
import { carregarChaveAdm, criarCriptoAdm } from './adm/chave-adm.js';
import { CUSTO_PRODUCAO } from './adm/senha.js';
import { criarEmailArquivo, criarEmailNulo, criarEmailSmtp } from './lib/email.js';

// Processo api-adm (Super ADM). Sobe SÓ com a chave dele: se o ambiente trouxer CHAVE_DADOS/CHAVE_MESTRA/CHAVE_COFRE,
// recusa (isolamento de segredos). Abre adm.db e plataforma.db; o privado.db NÃO existe para este processo.
verificarAmbiente('adm');

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const logger = criarLogger();
const { adm, plataforma } = abrirBancos({ dir: diretorioDeDados(PASTA), processo: 'adm' });
const PRODUCAO = process.env.NODE_ENV === 'production';
const lista = (v, padrao = []) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : padrao);
const ADM_URL = process.env.ADM_URL || 'http://localhost:5173/acesso-restrito';
if (PRODUCAO && !/^https:\/\/[^/\s]+/i.test(ADM_URL)) throw new Error('Em produção defina ADM_URL com o endereço https da rota restrita (ex.: https://painel.seudominio.com/acesso-restrito).');

const cripto = criarCriptoAdm(carregarChaveAdm({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-adm-dev'), logger }));
let email;
if (process.env.SMTP_URL) email = criarEmailSmtp({ url: process.env.SMTP_URL, remetente: process.env.EMAIL_REMETENTE });
else if (!PRODUCAO) email = criarEmailArquivo({ pasta: path.join(PASTA, '.emails-dev-adm'), producao: false });
else { email = criarEmailNulo(logger); logger.warn('email_nao_configurado', { aviso: 'SMTP_URL ausente: alertas e recuperação do Super ADM não serão enviados.' }); }

if (PRODUCAO && process.env.TRUST_PROXY === undefined) {
  logger.warn('trust_proxy_nao_configurado', { aviso: 'TRUST_PROXY ausente em produção: atrás de proxy/CDN todos parecem vir do mesmo IP e o limite por IP vira compartilhado. Defina o nº de proxies (ou ignore se o servidor é exposto direto).' });
}

const ponte = criarPonte({ chave: carregarChavePonte({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-ponte-dev'), logger }) });

// Segundo fator (código do aplicativo): DESLIGADO por padrão nesta fase de desenvolvimento (decisão do dono).
// Religar: ADM_2FA=ligado no .env.adm e rodar `npm run adm:resgate` para cadastrar o aplicativo.
const DOIS_FATORES = process.env.ADM_2FA === 'ligado';
if (!DOIS_FATORES && PRODUCAO) {
  logger.warn('adm_2fa_desligado', { aviso: 'ATENÇÃO: o login do Super ADM está só com usuário e senha (ADM_2FA desligado). Ligue o 2FA antes de ir para produção.' });
}

const { app } = criarAppAdm({
  exigir2fa: DOIS_FATORES,
  permitirEvolutionLocal: evolutionLocalPermitido(),
  adm, plataforma, cripto, email, ponte, logger, producao: PRODUCAO, admUrl: ADM_URL,
  custo: PRODUCAO ? CUSTO_PRODUCAO : Number(process.env.BCRYPT_COST) || CUSTO_PRODUCAO,
  origens: lista(process.env.ADM_ORIGENS, ['http://localhost:5173']),
  ipsPermitidos: lista(process.env.ADM_IPS),
  trustProxy: process.env.TRUST_PROXY === undefined ? undefined : Number(process.env.TRUST_PROXY),
});

// HOST (opcional): endereço em que escuta (`npm run iniciar` usa 127.0.0.1). Sem HOST: o padrão do Node.
const servidor = app.listen(portaDe(process.env.ADM_PORT, 3002), ...(process.env.HOST ? [process.env.HOST] : []), () => {
  console.log(`API ADM rodando em http://localhost:${servidor.address().port}`);
});
