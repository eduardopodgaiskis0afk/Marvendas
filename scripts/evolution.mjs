// Evolution API local no Docker (O9): `npm run evolution:<comando>`.
//   preparar → cria docker/evolution/.env a partir do modelo, com API Key global e senha do banco ALEATÓRIAS (não sobrescreve)
//   subir    → docker compose up -d  (a 1ª vez BAIXA as imagens: evolution-api, postgres, redis)
//   parar    → docker compose down   (os dados ficam nos volumes do Docker)
//   estado   → docker compose ps e se a API responde em http://localhost:8080
//   logs     → últimas linhas do log da API
// Nada é exposto na rede: a API escuta só em 127.0.0.1:8080 (veja docker/evolution/docker-compose.yml).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PASTA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docker', 'evolution');
const ENV = path.join(PASTA, '.env');
const MODELO = path.join(PASTA, '.env.example');
const comando = process.argv[2];
const sair = (msg, codigo = 1) => { (codigo ? console.error : console.log)(msg); process.exit(codigo); };

const docker = (args, mostrar = true) => spawnSync('docker', args, { cwd: PASTA, stdio: mostrar ? 'inherit' : 'pipe', shell: process.platform === 'win32' });
function exigirDocker() {
  const r = docker(['version', '--format', '{{.Server.Version}}'], false);
  if (r.status !== 0) sair('✖ O Docker não está disponível. Instale e abra o Docker Desktop, espere ele dizer que está rodando e tente de novo.');
}
const compose = (args) => docker(['compose', '-f', 'docker-compose.yml', ...args]);

function responde() {
  return new Promise((ok) => {
    const r = http.get({ host: '127.0.0.1', port: 8080, path: '/', timeout: 2000 }, (res) => { res.resume(); ok(res.statusCode); });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', () => ok(null));
  });
}

if (comando === 'preparar') {
  if (fs.existsSync(ENV)) sair('docker/evolution/.env já existe: nada foi alterado. (Apague o arquivo só se quiser chaves novas: as conexões já criadas deixam de funcionar.)', 0);
  const chave = crypto.randomBytes(24).toString('hex');
  const senha = crypto.randomBytes(18).toString('hex');
  const texto = fs.readFileSync(MODELO, 'utf8')
    .replace('AUTHENTICATION_API_KEY=__GERAR__', `AUTHENTICATION_API_KEY=${chave}`)
    .replace('POSTGRES_PASSWORD=__GERAR__', `POSTGRES_PASSWORD=${senha}`)
    .replace('__SENHA_BANCO__', senha);
  fs.writeFileSync(ENV, texto, { mode: 0o600 });
  sair([
    '✔ docker/evolution/.env criado com uma API Key global e uma senha de banco aleatórias.',
    '  A API Key está no próprio arquivo (AUTHENTICATION_API_KEY); ela não é mostrada aqui de propósito.',
    '  Próximo passo: npm run evolution:subir',
  ].join('\n'), 0);
} else if (comando === 'subir') {
  if (!fs.existsSync(ENV)) sair('✖ Falta docker/evolution/.env. Rode antes:  npm run evolution:preparar');
  exigirDocker();
  console.log('Subindo a Evolution (na primeira vez o Docker baixa as imagens; pode demorar alguns minutos)…');
  if (compose(['up', '-d']).status !== 0) sair('✖ O Docker não conseguiu subir a Evolution. Veja a mensagem acima.');
  sair([
    '✔ Evolution subindo em http://localhost:8080 (leva alguns segundos para responder; confira com npm run evolution:estado).',
    '  No sistema, entre como Super Admin › Plataforma › Integrações e informe:',
    '    Endereço: http://localhost:8080',
    '    API Key:  o valor de AUTHENTICATION_API_KEY em docker/evolution/.env',
  ].join('\n'), 0);
} else if (comando === 'parar') {
  exigirDocker();
  const ok = compose(['down']).status === 0;
  sair(ok ? '✔ Evolution parada. As conexões criadas continuam guardadas nos volumes do Docker.' : '✖ Não foi possível parar. Veja a mensagem acima.', ok ? 0 : 1);
} else if (comando === 'estado') {
  exigirDocker();
  compose(['ps']);
  const s = await responde();
  sair(s ? `✔ A API responde em http://localhost:8080 (HTTP ${s}).` : '✖ A API não responde em http://localhost:8080.', 0);
} else if (comando === 'logs') {
  exigirDocker();
  compose(['logs', '--tail', '100', 'api']);
} else {
  sair('Use: npm run evolution:preparar | evolution:subir | evolution:parar | evolution:estado | evolution:logs');
}
