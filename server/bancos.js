import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBanco } from './db.js';

// Três bancos fisicamente separados (T12). A BARREIRA do Super ADM é estrutural: o processo dele recebe
// um objeto que simplesmente NÃO TEM o banco privado. Não existe tabela de cliente, WhatsApp ou credencial
// na conexão dele, então não há consulta (nem injeção de SQL) que a alcance.
//
//   adm.db        segurança do Super ADM (senha, TOTP, chaves de resgate, sessões, eventos)   → só api-adm
//   plataforma.db contas (metadados), assinaturas, métricas agregadas (números)              → api-adm e api-app/worker
//   privado.db    tudo do comprador: usuários, clientes, produtos, cobranças, WhatsApp, cofre → só api-app e worker

const BASE = path.dirname(fileURLToPath(import.meta.url));
export const MIGRACOES = Object.freeze({
  adm: path.join(BASE, 'migrations', 'adm'),
  plataforma: path.join(BASE, 'migrations', 'plataforma'),
  privado: path.join(BASE, 'migrations', 'privado'),
});

// Quais bancos cada processo pode abrir. Qualquer outro é inalcançável a partir dele.
export const BANCOS_POR_PROCESSO = Object.freeze({
  adm: Object.freeze(['adm', 'plataforma']),
  app: Object.freeze(['privado', 'plataforma']),
  worker: Object.freeze(['privado', 'plataforma']),
});

// Abre (e migra) SOMENTE os bancos permitidos ao processo. `dir` = ':memory:' dá bancos em memória (testes).
export function abrirBancos({ dir, processo }) {
  const permitidos = BANCOS_POR_PROCESSO[processo];
  if (!permitidos) throw new Error(`Processo desconhecido: ${processo}`);
  const emMemoria = dir === ':memory:';
  if (!emMemoria) fs.mkdirSync(dir, { recursive: true });

  const bancos = {};
  for (const nome of permitidos) {
    bancos[nome] = abrirBanco(emMemoria ? ':memory:' : path.join(dir, `${nome}.db`), MIGRACOES[nome]);
  }
  return Object.freeze(bancos);
}

// Quem já usava o app antes da T12 tem UM arquivo (recarga.db): ele vira o privado.db, com seus -wal/-shm.
// Só renomeia (nada é copiado nem apagado) e só se o privado.db ainda não existir.
export function adotarBancoLegado({ dir, legado }) {
  const destino = path.join(dir, 'privado.db');
  if (fs.existsSync(destino) || !fs.existsSync(legado)) return false;
  fs.mkdirSync(dir, { recursive: true });
  for (const sufixo of ['', '-wal', '-shm']) {
    if (fs.existsSync(legado + sufixo)) fs.renameSync(legado + sufixo, destino + sufixo);
  }
  return true;
}
