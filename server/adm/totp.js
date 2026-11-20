import crypto from 'node:crypto';

// TOTP (RFC 6238) com HMAC-SHA1, 6 dígitos, passo de 30 s: o formato aceito por Google Authenticator, Authy,
// 1Password, etc. Implementação própria e pequena (sem dependência) e testada com os vetores oficiais da RFC.
// O segredo é base32 (RFC 4648), como os aplicativos esperam.

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const PASSO_SEGUNDOS = 30;

export function base32Codificar(buf) {
  let bits = 0;
  let valor = 0;
  let saida = '';
  for (const byte of buf) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      saida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) saida += ALFABETO[(valor << (5 - bits)) & 31];
  return saida;
}

export function base32Decodificar(texto) {
  const limpo = String(texto).toUpperCase().replace(/[\s=-]/g, '');
  if (!/^[A-Z2-7]+$/.test(limpo)) throw new Error('Segredo base32 inválido.');
  let bits = 0;
  let valor = 0;
  const bytes = [];
  for (const c of limpo) {
    valor = (valor << 5) | ALFABETO.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// 20 bytes aleatórios (160 bits, o tamanho do HMAC-SHA1) em base32
export const gerarSegredo = () => base32Codificar(crypto.randomBytes(20));

export const passoDe = (agora) => Math.floor(agora.getTime() / 1000 / PASSO_SEGUNDOS);

// Código de `digitos` dígitos para um passo de tempo (RFC 4226 §5.3, truncamento dinâmico)
export function codigoDoPasso(segredoBase32, passo, digitos = 6) {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));
  const h = crypto.createHmac('sha1', base32Decodificar(segredoBase32)).update(contador).digest();
  const deslocamento = h[h.length - 1] & 0x0f;
  const n = ((h[deslocamento] & 0x7f) << 24) | (h[deslocamento + 1] << 16) | (h[deslocamento + 2] << 8) | h[deslocamento + 3];
  return String(n % 10 ** digitos).padStart(digitos, '0');
}

const iguais = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Confere um código digitado. Aceita o passo atual e ±`janela` (relógio levemente fora de hora).
// ANTI-REPLAY: só vale um passo MAIOR que `ultimoPasso` (o último já aceito). Devolve o passo aceito (para ser
// gravado) ou null. Percorre SEMPRE todos os passos candidatos, sem sair no primeiro acerto.
export function verificarTotp(segredoBase32, codigo, { agora = new Date(), ultimoPasso = 0, janela = 1 } = {}) {
  if (typeof codigo !== 'string' || !/^\d{6}$/.test(codigo)) return null;
  const atual = passoDe(agora);
  let aceito = null;
  for (let p = atual - janela; p <= atual + janela; p += 1) {
    const confere = iguais(codigoDoPasso(segredoBase32, p), codigo);
    if (confere && p > ultimoPasso && (aceito === null || p > aceito)) aceito = p;
  }
  return aceito;
}

// URI para o aplicativo (e para o QR code). O rótulo e o emissor ficam na URI, o segredo também: só mostrar no setup.
export function uriOtpauth({ segredo, conta, emissor = 'Recarga ADM' }) {
  const rotulo = encodeURIComponent(`${emissor}:${conta}`);
  return `otpauth://totp/${rotulo}?secret=${segredo}&issuer=${encodeURIComponent(emissor)}&algorithm=SHA1&digits=6&period=${PASSO_SEGUNDOS}`;
}
