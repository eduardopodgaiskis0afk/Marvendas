import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBancos } from './bancos.js';
import { diretorioDeDados, verificarAmbiente } from './config-processo.js';
import { criarJobs } from './jobs/index.js';
import { criarLogger } from './lib/logger.js';

// Processo worker: tarefas em segundo plano (retenção, reconciliação; régua e WhatsApp nas próximas tarefas).
// Abre privado.db e plataforma.db; nunca o adm.db, e nunca recebe a chave do Super ADM.
verificarAmbiente('worker');

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const logger = criarLogger();
const { privado, plataforma } = abrirBancos({ dir: diretorioDeDados(PASTA), processo: 'worker' });
const jobs = criarJobs({ privado, plataforma, logger, retencaoDias: Number(process.env.RETENCAO_EXCLUIDOS_DIAS) || 30 });

jobs.iniciar({ manterVivo: true });
console.log('Worker rodando');

const encerrar = () => { jobs.parar(); process.exit(0); };
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
