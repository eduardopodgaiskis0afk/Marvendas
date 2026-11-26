import zlib from 'node:zlib';

// Imagem do plano. NÃO confia no nome nem no tipo enviados: o formato sai dos primeiros bytes. Depois o arquivo é
// REESCRITO guardando só os blocos necessários para exibir (PNG/JPEG/WebP): somem EXIF/GPS, textos, perfis, comentários,
// animação e qualquer byte depois do fim do arquivo (onde se esconde carga em arquivo "poliglota"). Sem dependência nativa.
export const IMAGEM_MAX_BYTES = 500_000;
const LADO_MIN = 32;
const LADO_MAX = 2000;
const E = (m) => Object.assign(new Error(m), { publico: true });
const INVALIDA = () => E('Imagem inválida ou corrompida.');

const confereLados = (largura, altura) => {
  if (!Number.isInteger(largura) || !Number.isInteger(altura) || largura < 1 || altura < 1) throw INVALIDA();
  if (largura < LADO_MIN || altura < LADO_MIN) throw E(`Imagem muito pequena: use pelo menos ${LADO_MIN}×${LADO_MIN} pixels (dimensões).`);
  if (largura > LADO_MAX || altura > LADO_MAX) throw E(`Imagem muito grande: use no máximo ${LADO_MAX}×${LADO_MAX} pixels (dimensões).`);
};

// ---------- PNG ----------
const PNG_ASSINATURA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_MANTER = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'gAMA', 'cHRM', 'sRGB']);

function sanitizarPng(b) {
  const saida = [PNG_ASSINATURA];
  let pos = 8;
  let largura = 0;
  let altura = 0;
  let idat = false;
  let fim = false;
  let n = 0;
  while (pos + 12 <= b.length && !fim) {
    if ((n += 1) > 10_000) throw INVALIDA();
    const tam = b.readUInt32BE(pos);
    if (tam > b.length) throw INVALIDA();
    const fimChunk = pos + 12 + tam;
    if (fimChunk > b.length) throw INVALIDA();
    const tipo = b.toString('latin1', pos + 4, pos + 8);
    if (zlib.crc32(b.subarray(pos + 4, pos + 8 + tam)) !== b.readUInt32BE(pos + 8 + tam)) throw INVALIDA();
    if (n === 1) {
      if (tipo !== 'IHDR' || tam !== 13) throw INVALIDA();
      largura = b.readUInt32BE(pos + 8);
      altura = b.readUInt32BE(pos + 12);
      confereLados(largura, altura);
    }
    if (tipo === 'IDAT') idat = true;
    if (tipo === 'IEND') fim = true;
    if (PNG_MANTER.has(tipo)) saida.push(b.subarray(pos, fimChunk));
    pos = fimChunk;
  }
  if (!idat || !fim) throw INVALIDA();
  return { mime: 'image/png', bytes: Buffer.concat(saida), largura, altura };
}

// ---------- JPEG ----------
function sanitizarJpeg(b) {
  const saida = [Buffer.from([0xff, 0xd8])];
  let pos = 2;
  let largura = 0;
  let altura = 0;
  let sos = false;
  let n = 0;
  while (pos + 4 <= b.length) {
    if ((n += 1) > 10_000) throw INVALIDA();
    if (b[pos] !== 0xff) throw INVALIDA();
    const m = b[pos + 1];
    if (m === 0xff) { pos += 1; continue; }              // preenchimento
    if (m === 0xd9) break;                                // EOI
    const tam = b.readUInt16BE(pos + 2);
    if (tam < 2 || pos + 2 + tam > b.length) throw INVALIDA();
    const segmento = b.subarray(pos, pos + 2 + tam);
    const manter = m === 0xdb || m === 0xc4 || m === 0xdd || m === 0xc0 || m === 0xc1 || m === 0xc2 || m === 0xda;
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      if (tam < 8) throw INVALIDA();
      altura = b.readUInt16BE(pos + 5);
      largura = b.readUInt16BE(pos + 7);
      const comps = b[pos + 9];
      if (comps !== 1 && comps !== 3) throw E('Imagem JPEG em formato não suportado (use RGB ou tons de cinza).');
      confereLados(largura, altura);
    } else if ((m >= 0xc3 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) || m === 0xc8) {
      throw E('Imagem JPEG em formato não suportado.');
    }
    if (manter) saida.push(segmento);
    pos += 2 + tam;
    if (m === 0xda) {
      // dados da imagem: até o próximo marcador de verdade (0xFF seguido de algo que não seja 00 nem RSTn)
      sos = true;
      const ini = pos;
      while (pos + 1 < b.length && !(b[pos] === 0xff && b[pos + 1] !== 0x00 && !(b[pos + 1] >= 0xd0 && b[pos + 1] <= 0xd7) && b[pos + 1] !== 0xff)) pos += 1;
      if (pos + 1 >= b.length) throw INVALIDA();
      saida.push(b.subarray(ini, pos));
    }
  }
  if (!sos || largura === 0) throw INVALIDA();
  saida.push(Buffer.from([0xff, 0xd9]));
  return { mime: 'image/jpeg', bytes: Buffer.concat(saida), largura, altura };
}

// ---------- WebP ----------
function sanitizarWebp(b) {
  if (b.toString('latin1', 8, 12) !== 'WEBP') throw INVALIDA();
  const total = b.readUInt32LE(4) + 8;
  if (total > b.length || total < 20) throw INVALIDA();
  const chunks = [];
  let pos = 12;
  while (pos + 8 <= total) {
    const tipo = b.toString('latin1', pos, pos + 4);
    const tam = b.readUInt32LE(pos + 4);
    const fim = pos + 8 + tam;
    if (fim > total) throw INVALIDA();
    chunks.push({ tipo, dados: b.subarray(pos + 8, fim) });
    pos = fim + (tam % 2);
  }
  let largura = 0;
  let altura = 0;
  const ficam = [];
  const vp8x = chunks.find((c) => c.tipo === 'VP8X');
  if (vp8x) {
    if (vp8x.dados.length !== 10) throw INVALIDA();
    if (vp8x.dados[0] & 0x02 || chunks.some((c) => c.tipo === 'ANIM' || c.tipo === 'ANMF')) throw E('WebP animado não é aceito.');
    largura = vp8x.dados.readUIntLE(4, 3) + 1;
    altura = vp8x.dados.readUIntLE(7, 3) + 1;
  }
  for (const c of chunks) {
    if (c.tipo === 'VP8X') {
      const novo = Buffer.from(c.dados);
      novo[0] &= 0x10; // só mantém "tem alfa": some ICC, EXIF, XMP e animação
      ficam.push({ tipo: 'VP8X', dados: novo });
    } else if (c.tipo === 'VP8 ' || c.tipo === 'VP8L' || c.tipo === 'ALPH') {
      ficam.push(c);
      if (!vp8x && c.tipo === 'VP8L') {
        if (c.dados.length < 5 || c.dados[0] !== 0x2f) throw INVALIDA();
        const bits = c.dados.readUInt32LE(1);
        largura = (bits & 0x3fff) + 1; altura = ((bits >>> 14) & 0x3fff) + 1;
      }
      if (!vp8x && c.tipo === 'VP8 ') {
        if (c.dados.length < 10 || c.dados[3] !== 0x9d || c.dados[4] !== 0x01 || c.dados[5] !== 0x2a) throw INVALIDA();
        largura = c.dados.readUInt16LE(6) & 0x3fff; altura = c.dados.readUInt16LE(8) & 0x3fff;
      }
    }
  }
  if (!ficam.some((c) => c.tipo === 'VP8 ' || c.tipo === 'VP8L')) throw INVALIDA();
  confereLados(largura, altura);
  const corpo = Buffer.concat([Buffer.from('WEBP'), ...ficam.map((c) => {
    const cab = Buffer.alloc(8);
    cab.write(c.tipo, 0, 'latin1');
    cab.writeUInt32LE(c.dados.length, 4);
    return Buffer.concat([cab, c.dados, c.dados.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  })]);
  const cab = Buffer.alloc(8);
  cab.write('RIFF');
  cab.writeUInt32LE(corpo.length, 4);
  return { mime: 'image/webp', bytes: Buffer.concat([cab, corpo]), largura, altura };
}

// Devolve { mime, bytes, largura, altura } (já reescrito) ou lança Error com `publico: true` e mensagem para o usuário.
export function sanitizarImagem(entrada) {
  if (!Buffer.isBuffer(entrada) || entrada.length === 0) throw E('Formato não aceito: envie uma imagem PNG, JPEG ou WebP.');
  if (entrada.length > IMAGEM_MAX_BYTES) throw E('Imagem grande demais (máximo 500 KB).');
  if (entrada.length >= 12 && entrada.subarray(0, 8).equals(PNG_ASSINATURA)) return sanitizarPng(entrada);
  if (entrada.length >= 4 && entrada[0] === 0xff && entrada[1] === 0xd8 && entrada[2] === 0xff) return sanitizarJpeg(entrada);
  if (entrada.length >= 12 && entrada.toString('latin1', 0, 4) === 'RIFF' && entrada.toString('latin1', 8, 12) === 'WEBP') return sanitizarWebp(entrada);
  throw E('Formato não aceito: envie uma imagem PNG, JPEG ou WebP.');
}
