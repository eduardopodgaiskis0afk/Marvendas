import crypto from 'node:crypto';

// "Envelope selado" com CHAVE PÚBLICA (O1). O Super ADM grava a credencial GLOBAL de uma integração (ex.: API Key da Evolution) no
// plataforma.db, mas o processo dele (api-adm) NÃO pode decifrá-la: ele só tem a chave PÚBLICA. Só o api-app e o worker, que já têm a
// CHAVE_COFRE, conseguem abrir. Assim uma falha no Super ADM nunca expõe a chave global já gravada.
//
// Esquema: X25519 (troca de chaves) + HKDF-SHA256 + AES-256-GCM, com chave efêmera por gravação.
//   - Par de chaves da plataforma: DERIVADO da CHAVE_COFRE (HKDF, rótulo próprio). Não há arquivo nem variável nova.
//   - Selado: sx1.<kid>.<base64url(publicaEfemera(32) | iv(12) | tag(16) | dados)>; `kid` identifica a chave pública usada.
//   - AAD amarra o texto cifrado ao seu uso (ex.: "integracao:evolution"): copiado para outro uso, não abre.
const PREFIXO_DER_PRIVADA = Buffer.from('302e020100300506032b656e04220420', 'hex'); // PKCS#8 de uma chave X25519 (32 bytes a seguir)
const PREFIXO_DER_PUBLICA = Buffer.from('302a300506032b656e032100', 'hex');          // SPKI de uma chave X25519
const FORMATO = /^sx1\.([0-9a-f]{8})\.([A-Za-z0-9_-]+)$/;
const ERRO = 'Credencial selada inválida ou chave diferente.'; // sem detalhes de propósito

const kidDe = (publicaCrua) => crypto.createHash('sha256').update(publicaCrua).digest('hex').slice(0, 8);
const crua = (chavePublica) => chavePublica.export({ format: 'der', type: 'spki' }).subarray(PREFIXO_DER_PUBLICA.length);
const publicaDeCrua = (bytes) => crypto.createPublicKey({ key: Buffer.concat([PREFIXO_DER_PUBLICA, bytes]), format: 'der', type: 'spki' });
const chaveSimetrica = (segredo, efemera, destino, aad) => Buffer.from(crypto.hkdfSync('sha256', segredo, Buffer.concat([efemera, destino]), `recarga/selo/v1/${aad}`, 32));

// Só no api-app/worker: a chave da plataforma a partir da CHAVE_COFRE (base64, >= 32 bytes).
export function chavesDoSelo(chaveCofre) {
  const bytes = Buffer.from(String(chaveCofre ?? '').trim(), 'base64');
  if (bytes.length < 32) throw new Error('CHAVE_COFRE inválida para o selo de integrações.');
  const semente = Buffer.from(crypto.hkdfSync('sha256', bytes, Buffer.alloc(0), 'recarga/integracoes/x25519', 32));
  const privada = crypto.createPrivateKey({ key: Buffer.concat([PREFIXO_DER_PRIVADA, semente]), format: 'der', type: 'pkcs8' });
  const publicaCrua = crua(crypto.createPublicKey(privada));
  const kid = kidDe(publicaCrua);
  return {
    kid,
    publica: publicaCrua.toString('base64'), // isto é o que vai para o plataforma.db (pode ser público)
    abrir(selado, aad) {
      const m = FORMATO.exec(typeof selado === 'string' ? selado : '');
      if (!m || m[1] !== kid) throw new Error(ERRO);
      const b = Buffer.from(m[2], 'base64url');
      if (b.length < 32 + 12 + 16 + 1) throw new Error(ERRO);
      const efemera = b.subarray(0, 32);
      try {
        const segredo = crypto.diffieHellman({ privateKey: privada, publicKey: publicaDeCrua(efemera) });
        const d = crypto.createDecipheriv('aes-256-gcm', chaveSimetrica(segredo, efemera, publicaCrua, aad), b.subarray(32, 44));
        d.setAAD(Buffer.from(aad));
        d.setAuthTag(b.subarray(44, 60));
        return Buffer.concat([d.update(b.subarray(60)), d.final()]).toString('utf8');
      } catch { throw new Error(ERRO); }
    },
  };
}

// Em qualquer processo (inclusive o api-adm): sela com a chave PÚBLICA. Quem sela não consegue abrir.
export function selar(publicaBase64, texto, aad) {
  const destino = Buffer.from(String(publicaBase64 ?? ''), 'base64');
  if (destino.length !== 32) throw new Error('Chave pública de integrações inválida.');
  const publica = publicaDeCrua(destino);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  const efemera = crua(publicKey);
  const segredo = crypto.diffieHellman({ privateKey, publicKey: publica });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chaveSimetrica(segredo, efemera, destino, aad), iv);
  c.setAAD(Buffer.from(aad));
  const dados = Buffer.concat([c.update(Buffer.from(texto, 'utf8')), c.final()]);
  return `sx1.${kidDe(destino)}.${Buffer.concat([efemera, iv, c.getAuthTag(), dados]).toString('base64url')}`;
}

export const kidDaPublica = (publicaBase64) => kidDe(Buffer.from(String(publicaBase64 ?? ''), 'base64'));
