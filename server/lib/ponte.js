import crypto from 'node:crypto';
import fs from 'node:fs';

// PONTE DE IDENTIDADE: como o Super ADM (autenticado no api-adm, com 2FA) entra no PRÓPRIO ambiente de comprador
// (api-app) sem ter conta de comprador nem passar pelas barreiras. É um "bilhete":
//   - assinado com HMAC-SHA256 (chave CHAVE_PONTE, compartilhada só entre api-adm e api-app)
//   - vale 60 segundos e UMA vez (o api-app grava o jti; reapresentar é recusado)
//   - NÃO carrega conta de destino: o destino é a conta de uso próprio designada no privado.db (que o Super ADM não
//     alcança). Mesmo um api-adm comprometido, que consegue assinar bilhetes, só entra na conta do próprio dono.
// A chave NÃO decifra nenhum dado de comprador (por isso pode existir nos dois processos sem quebrar o isolamento).
export const TTL_MAX_MS = 60_000;
const FOLGA_RELOGIO_MS = 5_000;
const VERSAO = 'p1';
const FINALIDADE = 'uso-proprio';

const b64 = (buf) => Buffer.from(buf).toString('base64url');

function derivar(chave) {
  if (typeof chave !== 'string' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(chave.trim())) throw new Error('CHAVE_PONTE ausente ou inválida: informe 32 bytes aleatórios em base64.');
  const bytes = Buffer.from(chave.trim(), 'base64');
  if (bytes.length < 32) throw new Error('CHAVE_PONTE precisa ter pelo menos 32 bytes em base64.');
  return Buffer.from(crypto.hkdfSync('sha256', bytes, Buffer.alloc(0), 'recarga/ponte/hmac-sha256', 32));
}

export function criarPonte({ chave, relogio = () => new Date(), ttlMs = TTL_MAX_MS }) {
  const k = derivar(chave);
  const assinar = (texto) => crypto.createHmac('sha256', k).update(texto).digest();

  return {
    emitir() {
      const i = relogio().getTime();
      const corpo = b64(JSON.stringify({ j: crypto.randomBytes(16).toString('base64url'), i, e: i + ttlMs, a: FINALIDADE }));
      return { bilhete: `${VERSAO}.${corpo}.${b64(assinar(`${VERSAO}.${corpo}`))}`, expiraEm: new Date(i + ttlMs).toISOString() };
    },

    // Devolve { jti } se o bilhete é autêntico, recente e de uso próprio; senão null. Não decide o destino.
    verificar(bilhete) {
      if (typeof bilhete !== 'string' || bilhete.length > 400) return null;
      const partes = bilhete.split('.');
      if (partes.length !== 3 || partes[0] !== VERSAO) return null;
      const esperado = assinar(`${partes[0]}.${partes[1]}`);
      const recebido = Buffer.from(partes[2], 'base64url');
      if (recebido.length !== esperado.length || !crypto.timingSafeEqual(recebido, esperado)) return null;
      let p;
      try { p = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8')); } catch { return null; }
      if (!p || typeof p !== 'object' || typeof p.j !== 'string' || p.j.length < 16 || p.j.length > 64 || p.a !== FINALIDADE) return null;
      if (!Number.isSafeInteger(p.i) || !Number.isSafeInteger(p.e) || p.e - p.i > TTL_MAX_MS) return null; // validade longa demais: forjado
      const agora = relogio().getTime();
      if (agora > p.e || p.i > agora + FOLGA_RELOGIO_MS) return null;
      return { jti: p.j };
    },
  };
}

// CHAVE_PONTE: obrigatória em produção (não sobe sem ela). Em desenvolvimento, se ausente, gera um arquivo local
// (fora do git) que os DOIS processos leem, para a ponte funcionar no `dev:tudo` sem configuração.
export function carregarChavePonte({ env = process.env, producao, arquivoDev, logger }) {
  if (env.CHAVE_PONTE) return env.CHAVE_PONTE;
  if (producao) {
    throw new Error('CHAVE_PONTE é obrigatória em produção (a mesma no api-app e no api-adm). Gere com: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"');
  }
  let chave = fs.existsSync(arquivoDev) ? fs.readFileSync(arquivoDev, 'utf8').trim() : '';
  if (!chave) {
    chave = crypto.randomBytes(32).toString('base64');
    fs.writeFileSync(arquivoDev, `${chave}\n`, { mode: 0o600 });
    logger?.warn('chave_ponte_dev_gerada', { aviso: 'CHAVE_PONTE ausente: chave de DESENVOLVIMENTO criada em arquivo local. Não use em produção.' });
  }
  return chave;
}
