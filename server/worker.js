import path from 'node:path';
import { publicarEstadoDasContas } from './lib/estado-sistema.js';
import { criarServicoMensagens } from './services/mensagens.js';
import { protegerProvedores } from './lib/whatsapp-bloqueio.js';
import { fileURLToPath } from 'node:url';
import { abrirBancos } from './bancos.js';
import { diretorioDeDados, evolutionLocalPermitido, verificarAmbiente } from './config-processo.js';
import { criarJobs } from './jobs/index.js';
import { criarLogger } from './lib/logger.js';
import { criarCripto } from './lib/cripto.js';
import { carregarChaves } from './lib/chaves.js';
import { criarEvolutionProvider } from './lib/whatsapp/evolution.js';
import { criarEvolutionSistemaProvider } from './lib/whatsapp/evolution-sistema.js';
import { criarMetaProvider } from './lib/whatsapp/meta.js';
import { criarCofre, carregarChaveCofre } from './lib/cofre.js';
import { chavesDoSelo } from './lib/selo.js';
import { criarEvolutionGlobal, publicarChavePublica } from './lib/evolution-global.js';
import { criarRegua } from './services/regua.js';
import { criarEmailArquivo, criarEmailNulo, criarEmailSmtp } from './lib/email.js';

// Processo worker: tarefas em segundo plano (retenção, reconciliação; régua e WhatsApp nas próximas tarefas).
// Abre privado.db e plataforma.db; nunca o adm.db, e nunca recebe a chave do Super ADM.
verificarAmbiente('worker');

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const logger = criarLogger();
const { privado, plataforma } = abrirBancos({ dir: diretorioDeDados(PASTA), processo: 'worker' });
// A régua precisa decifrar o telefone do cliente (mesma chave de dados do app) e enviar pelo provedor de WhatsApp.
const PRODUCAO = process.env.NODE_ENV === 'production';
const cripto = criarCripto(carregarChaves({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-dev'), logger }));
// E-mail (avisos de troca de e-mail de login): SMTP quando configurado; em dev, arquivos; senão, nulo + aviso.
const email = process.env.SMTP_URL
  ? criarEmailSmtp({ url: process.env.SMTP_URL, remetente: process.env.EMAIL_REMETENTE })
  : (!PRODUCAO ? criarEmailArquivo({ pasta: path.join(PASTA, '.emails-dev'), producao: false }) : criarEmailNulo(logger));
// O worker envia pelo MESMO provedor da empresa: precisa abrir o cofre (chave do Evolution) com a mesma CHAVE_COFRE do app.
const chaveCofre = carregarChaveCofre({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-cofre-dev'), logger });
const cofre = criarCofre({ db: privado, cripto: criarCripto(chaveCofre) });
// Evolution GLOBAL (O1): o worker abre o selo e faz a verificação REAL pedida pelo Super ADM.
const selo = chavesDoSelo(chaveCofre.chave);
publicarChavePublica(plataforma, selo);
const evolutionGlobal = criarEvolutionGlobal({ plataforma, selo, permitirLocal: evolutionLocalPermitido() });
// O3: a guarda da plataforma (bloqueio de conta / pausa geral) fica colada aos provedores do worker também.
const provedoresWhatsapp = protegerProvedores({ EVOLUTION: criarEvolutionProvider({ db: privado, cofre, permitirLocal: evolutionLocalPermitido() }), META_CLOUD: criarMetaProvider({ db: privado, cofre }), EVOLUTION_SISTEMA: criarEvolutionSistemaProvider({ db: privado, cofre, evolutionGlobal }) }, plataforma);
// O6: envios manuais AGENDADOS saem pelo mesmo serviço do envio manual (mesmas guardas)
const mensagensAgendadas = criarServicoMensagens(privado, { provedores: provedoresWhatsapp, cripto, appUrl: process.env.APP_URL || 'http://localhost:5173' });
const regua = criarRegua(privado, { provedores: provedoresWhatsapp, cripto, appUrl: process.env.APP_URL || 'http://localhost:5173' });
const jobs = criarJobs({ privado, plataforma, logger, retencaoDias: Number(process.env.RETENCAO_EXCLUIDOS_DIAS) || 30, regua, evolutionGlobal, provedoresWhatsapp, mensagensAgendadas, email,
  publicarEstado: (agora) => publicarEstadoDasContas(privado, plataforma, { agora, provedores: provedoresWhatsapp, cofre }), appUrl: process.env.APP_URL || 'http://localhost:5173' });

jobs.iniciar({ manterVivo: true });
console.log('Worker rodando');

const encerrar = () => { jobs.parar(); process.exit(0); };
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
