import crypto from 'node:crypto';

// Chaves de resgate offline (para imprimir/guardar fora do computador). Cada chave tem 25 caracteres de um alfabeto
// sem confusão visual (sem 0/O, 1/I), em 5 grupos de 5: 25 × log2(32) = 125 bits de entropia. Com tanta entropia,
// um hash rápido seria suficiente; usa-se scrypt (custoso) com sal próprio por chave mesmo assim, para que um vazamento
// do banco não ajude em nada. O banco guarda SÓ sal + hash; a chave em si nunca é gravada nem registrada.

export const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const QUANTIDADE = 10;
const TAMANHO = 25;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function aleatoria() {
  let s = '';
  // 256 é múltiplo de 32: usar os 5 bits baixos de cada byte não cria viés no sorteio
  const bytes = crypto.randomBytes(TAMANHO);
  for (const b of bytes) s += ALFABETO[b & 31];
  return s;
}

export const formatar = (chave) => chave.match(/.{5}/g).join('-');
// Aceita minúsculas, espaços e hífens ao digitar
export const normalizar = (texto) => String(texto ?? '').toUpperCase().replace(/[\s-]/g, '');
export const formatoValido = (texto) => new RegExp(`^[${ALFABETO}]{${TAMANHO}}$`).test(normalizar(texto));

const derivar = (chave, sal) => crypto.scryptSync(chave, Buffer.from(sal, 'base64'), 32, SCRYPT).toString('base64');

// Gera o conjunto: devolve as chaves em claro (para mostrar UMA vez) e as linhas para gravar (só hash).
export function gerarConjunto(quantidade = QUANTIDADE) {
  const chaves = [];
  const linhas = [];
  for (let numero = 1; numero <= quantidade; numero += 1) {
    const chave = aleatoria();
    const sal = crypto.randomBytes(16).toString('base64');
    chaves.push({ numero, chave: formatar(chave) });
    linhas.push({ numero, sal, hash: derivar(chave, sal) });
  }
  return { chaves, linhas };
}

// Confere uma chave digitada contra as linhas ainda NÃO usadas do lote vigente. Percorre todas (tempo constante em
// relação a qual acertou). Devolve o `numero` da chave que casou ou null.
export function conferirChave(texto, linhasAtivas) {
  const chave = normalizar(texto);
  if (!formatoValido(chave)) return null;
  let achada = null;
  for (const linha of linhasAtivas) {
    const calculado = Buffer.from(derivar(chave, linha.sal), 'base64');
    const guardado = Buffer.from(linha.hash, 'base64');
    if (calculado.length === guardado.length && crypto.timingSafeEqual(calculado, guardado) && achada === null) achada = linha.numero;
  }
  return achada;
}
