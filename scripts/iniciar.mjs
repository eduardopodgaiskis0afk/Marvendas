// `npm run iniciar` (O9): sobe o sistema inteiro NESTA máquina, para desenvolvimento local.
//   site (Vite, 5173) + api (3001) + área restrita (3002) + worker (automação), cada processo com o ambiente dele (server/scripts/dev-tudo.js).
// Tudo escuta só em 127.0.0.1 (nada é exposto na rede). Ctrl+C para tudo. A Evolution (WhatsApp por QR) é opcional e roda no Docker:
// veja `npm run evolution:preparar` / `evolution:subir` e docs/INICIAR.md. Este script não baixa nem instala nada.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(RAIZ, 'server');
const falhar = (msg) => { console.error(`\n✖ ${msg}\n`); process.exit(1); };

const [maior, menor] = process.versions.node.split('.').map(Number);
if (maior < 22 || (maior === 22 && menor < 5)) falhar(`Node ${process.versions.node} é antigo: use o Node 22.5 ou mais novo (o banco usa node:sqlite).`);
if (!fs.existsSync(path.join(RAIZ, 'node_modules', 'vite'))) falhar('Faltam as dependências do site. Rode uma vez, na pasta do projeto:  npm install');
if (!fs.existsSync(path.join(SERVER, 'node_modules', 'express'))) falhar('Faltam as dependências do servidor. Rode uma vez:  cd server  e depois  npm install');
if (process.env.NODE_ENV === 'production') falhar('`npm run iniciar` é só para desenvolvimento local (NODE_ENV=production não é aceito aqui).');

// INICIAR_API_HOST: endereço em que a api escuta. Padrão 127.0.0.1 (só esta máquina). Veja docs/INICIAR.md antes de mudar.
const host = process.env.INICIAR_API_HOST || '127.0.0.1';
const ambienteServidor = {
  ...process.env,
  HOST: host,
  APP_URL: process.env.APP_URL || 'http://localhost:5173',
  // Evolution local (Docker em http://localhost:8080): liberada só em desenvolvimento (config-processo.js ignora em produção)
  EVOLUTION_PERMITIR_LOCAL: '1',
  // por onde a Evolution (dentro do Docker) chama a api para entregar os eventos do WhatsApp
  WHATSAPP_WEBHOOK_BASE: process.env.WHATSAPP_WEBHOOK_BASE || 'http://host.docker.internal:3001',
};

const filhos = [];
let encerrando = false;
function encerrar(codigo = 0) {
  if (encerrando) return;
  encerrando = true;
  console.log('\nEncerrando…');
  for (const f of filhos) { try { f.kill(); } catch { /* já saiu */ } }
  setTimeout(() => process.exit(codigo), 800);
}

function subir(nome, args, cwd, env) {
  const f = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const imprimir = (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => console.log(`[${nome}] ${l}`));
  f.stdout.on('data', imprimir);
  f.stderr.on('data', imprimir);
  f.on('exit', (c) => { if (!encerrando) { console.log(`[${nome}] parou (código ${c}). Encerrando o resto.`); encerrar(c || 1); } });
  filhos.push(f);
}

subir('servidor', ['scripts/dev-tudo.js'], SERVER, ambienteServidor);
subir('site', [path.join(RAIZ, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '5173', '--strictPort', '--host', '127.0.0.1'], RAIZ, process.env);

// Diz (sem inventar) se a Evolution local está respondendo
setTimeout(() => {
  const r = http.get({ host: '127.0.0.1', port: 8080, path: '/', timeout: 2000 }, (res) => {
    res.resume();
    console.log(`\n[evolution] respondendo em http://localhost:8080 (HTTP ${res.statusCode}). Configure em Plataforma › Integrações.`);
  });
  r.on('timeout', () => r.destroy(new Error('timeout')));
  r.on('error', () => console.log('\n[evolution] não está rodando (opcional). Para o WhatsApp por QR: npm run evolution:subir (precisa do Docker Desktop).'));
}, 3000);

setTimeout(() => {
  console.log('\n────────────────────────────────────────────');
  console.log(' Sistema:          http://localhost:5173');
  console.log(' Área restrita:    http://localhost:5173/acesso-restrito');
  console.log(' Parar tudo:       Ctrl+C');
  console.log('────────────────────────────────────────────\n');
}, 4000);

process.on('SIGINT', () => encerrar(0));
process.on('SIGTERM', () => encerrar(0));
