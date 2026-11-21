// CSV seguro (sem dependência). Exportar: toda célula que o Excel/Planilhas poderia tratar como fórmula
// (começa com = + - @ tab ou CR) ganha um apóstrofo na frente. Importar: lê aspas, quebras de linha dentro
// do campo, ; ou , como separador e BOM; recusa arquivo grande demais e byte nulo.
export const CSV_MAX_CARACTERES = 300_000;
const SEPARADOR = ';'; // Excel em português abre com ; sem assistente

export function escaparCelula(valor) {
  let t = valor === null || valor === undefined ? '' : String(valor);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[";,\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
}

export const montarCsv = (linhas) => `\ufeff${linhas.map((l) => l.map(escaparCelula).join(SEPARADOR)).join('\r\n')}\r\n`;

export function lerCsv(texto) {
  if (typeof texto !== 'string') throw new Error('Arquivo CSV inválido.');
  if (texto.length > CSV_MAX_CARACTERES) throw new Error('Arquivo grande demais (máximo 300 mil caracteres).');
  if (texto.includes('\u0000')) throw new Error('Arquivo CSV inválido.');
  const t = texto.replace(/^\ufeff/, '');
  const primeira = t.split(/\r?\n/, 1)[0];
  const sep = (primeira.match(/;/g) ?? []).length >= (primeira.match(/,/g) ?? []).length ? ';' : ',';

  const linhas = [];
  let linha = [];
  let campo = '';
  let aspas = false;
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') { campo += '"'; i += 1; } else if (c === '"') aspas = false; else campo += c;
    } else if (c === '"' && campo === '') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i += 1;
      linha.push(campo); campo = '';
      linhas.push(linha); linha = [];
    } else campo += c;
  }
  if (aspas) throw new Error('Aspas sem fechar no arquivo CSV.');
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas.filter((l) => l.some((x) => x.trim() !== ''));
}

// Desfaz só o apóstrofo que a exportação coloca (apóstrofo + caractere de fórmula).
export const desneutralizar = (t) => (/^'[=+\-@\t\r]/.test(t) ? t.slice(1) : t);
