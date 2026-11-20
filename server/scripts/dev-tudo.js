import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAVES_DE_DADOS, CHAVES_DO_ADM } from '../config-processo.js';

// Sobe os TRÊS processos para desenvolvimento, cada um com o ambiente que teria em produção:
//   app    → .env      (chaves de dados; nunca a do ADM)       porta 3001
//   adm    → .env.adm  (só a chave do ADM; nunca as de dados)  porta 3002
//   worker → .env      (chaves de dados)
// Antes de iniciar, remove do ambiente herdado do terminal as chaves que o processo NÃO pode ter.
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const processos = [
  { nome: 'app', arquivo: 'index.js', envFile: '.env', proibidas: CHAVES_DO_ADM },
  { nome: 'adm', arquivo: 'index-adm.js', envFile: '.env.adm', proibidas: CHAVES_DE_DADOS },
  { nome: 'worker', arquivo: 'worker.js', envFile: '.env', proibidas: CHAVES_DO_ADM },
];

const filhos = [];
let encerrando = false;
const encerrar = (codigo = 0) => {
  if (encerrando) return;
  encerrando = true;
  filhos.forEach((f) => f.kill());
  setTimeout(() => process.exit(codigo), 300);
};

for (const p of processos) {
  const env = { ...process.env };
  for (const k of p.proibidas) delete env[k];
  const filho = spawn(process.execPath, [`--env-file-if-exists=${p.envFile}`, p.arquivo], { cwd: RAIZ, env, stdio: 'pipe' });
  const prefixo = `[${p.nome}] `;
  const imprimir = (d) => String(d).split('\n').filter(Boolean).forEach((l) => console.log(prefixo + l));
  filho.stdout.on('data', imprimir);
  filho.stderr.on('data', imprimir);
  filho.on('exit', (codigo) => {
    console.log(`${prefixo}encerrou (código ${codigo})`);
    encerrar(codigo || 0);
  });
  filhos.push(filho);
}

process.on('SIGINT', () => encerrar(0));
process.on('SIGTERM', () => encerrar(0));
