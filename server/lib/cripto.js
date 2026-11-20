import crypto from 'node:crypto';

// Criptografia de dados pessoais em repouso (LGPD).
//  - AES-256-GCM: confidencialidade + integridade (qualquer adulteração é detectada).
//  - IV aleatório de 12 bytes por gravação: o mesmo telefone nunca gera o mesmo texto cifrado.
//  - AAD (dado associado): amarra o texto cifrado à conta dona. Copiar o contato de um cliente de
//    outra conta para esta (quem tem acesso de escrita ao arquivo do banco) falha na decifragem.
//  - HMAC-SHA256 com chave própria ("blind index"): permite BUSCAR/deduplicar por telefone sem
//    guardar o telefone. Sem a chave não dá para testar palpites (a faixa de telefones é pequena).
//  - Uma chave mestra única vira duas subchaves independentes (AES e HMAC) via HKDF.
//  - Rotação: o texto cifrado carrega o id da chave (kid). Troque CHAVE_MESTRA e passe a antiga em
//    CHAVE_MESTRA_ANTERIOR: o sistema ainda lê o que está cifrado com ela e recifra na inicialização.

const FORMATO = /^v1\.([0-9a-f]{8})\.([A-Za-z0-9_-]+)$/;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ERRO_DECIFRAR = 'Dado cifrado inválido ou chave incorreta.'; // propositalmente sem detalhes

function lerChave(valor, nome) {
  if (typeof valor !== 'string' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(valor.trim())) {
    throw new Error(`${nome} ausente ou inválida: informe 32 bytes aleatórios em base64.`);
  }
  const bytes = Buffer.from(valor.trim(), 'base64');
  if (bytes.length < 32) {
    throw new Error(`${nome} precisa ter pelo menos 32 bytes (gere com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))").`);
  }
  return bytes;
}

function derivar(mestra) {
  const sub = (rotulo) => Buffer.from(crypto.hkdfSync('sha256', mestra, Buffer.alloc(0), rotulo, 32));
  return {
    kid: crypto.createHash('sha256').update(mestra).digest('hex').slice(0, 8),
    aes: sub('recarga/contato/aes-256-gcm'),
    hmac: sub('recarga/contato/hmac-sha256'),
  };
}

export function criarCripto({ chave, chaveAnterior } = {}) {
  const atual = derivar(lerChave(chave, 'CHAVE_MESTRA'));
  const chaves = new Map([[atual.kid, atual]]);
  if (chaveAnterior) {
    const antiga = derivar(lerChave(chaveAnterior, 'CHAVE_MESTRA_ANTERIOR'));
    if (!chaves.has(antiga.kid)) chaves.set(antiga.kid, antiga);
  }

  return {
    // Texto cifrado tem formato v1.<kid>.<base64url(iv|tag|dados)>. E-mail ou telefone em claro nunca casam.
    ehCifrado: (valor) => typeof valor === 'string' && FORMATO.test(valor),

    // Cifrado com uma chave que não é mais a atual (precisa ser recifrado)
    precisaRecifrar(valor) {
      const m = typeof valor === 'string' ? FORMATO.exec(valor) : null;
      return m !== null && m[1] !== atual.kid;
    },

    cifrar(texto, aad) {
      if (typeof texto !== 'string') throw new TypeError('Só é possível cifrar texto.');
      const iv = crypto.randomBytes(IV_BYTES);
      const cifra = crypto.createCipheriv('aes-256-gcm', atual.aes, iv, { authTagLength: TAG_BYTES });
      cifra.setAAD(Buffer.from(String(aad)));
      const dados = Buffer.concat([cifra.update(texto, 'utf8'), cifra.final()]);
      const payload = Buffer.concat([iv, cifra.getAuthTag(), dados]).toString('base64url');
      return `v1.${atual.kid}.${payload}`;
    },

    decifrar(token, aad) {
      const m = typeof token === 'string' ? FORMATO.exec(token) : null;
      const chave = m && chaves.get(m[1]);
      if (!chave) throw new Error(ERRO_DECIFRAR);
      const buf = Buffer.from(m[2], 'base64url');
      if (buf.length < IV_BYTES + TAG_BYTES) throw new Error(ERRO_DECIFRAR);
      try {
        const decifra = crypto.createDecipheriv('aes-256-gcm', chave.aes, buf.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
        decifra.setAAD(Buffer.from(String(aad)));
        decifra.setAuthTag(buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
        return Buffer.concat([decifra.update(buf.subarray(IV_BYTES + TAG_BYTES)), decifra.final()]).toString('utf8');
      } catch {
        throw new Error(ERRO_DECIFRAR); // adulterado, aad errado ou chave errada: mesma resposta
      }
    },

    // Índice cego: o mesmo valor normalizado sempre dá o mesmo hash (com a chave atual)
    hash: (valor) => crypto.createHmac('sha256', atual.hmac).update(String(valor)).digest('hex'),
  };
}

export const chavesDoAmbiente = (env = process.env) => ({
  // CHAVE_DADOS é o nome atual; CHAVE_MESTRA continua aceita (nome antigo)
  chave: env.CHAVE_DADOS || env.CHAVE_MESTRA,
  chaveAnterior: env.CHAVE_DADOS_ANTERIOR || env.CHAVE_MESTRA_ANTERIOR || undefined,
});
