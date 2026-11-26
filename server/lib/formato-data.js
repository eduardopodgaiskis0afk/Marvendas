// Formatos de data das mensagens (T21). A entrada é SEMPRE uma string AAAA-MM-DD (data de calendário, sem hora): nada aqui usa
// Date nem fuso horário, então 2026-12-31 nunca vira 30/12 nem 01/01 por causa de fuso.
const ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// Cada preset: nome (o que a empresa escolhe), exemplo e como montar. O nome é a chave guardada no banco.
const PRESETS = {
  'DD/MM/AAAA': ({ d, m, a }) => `${d}/${m}/${a}`,
  'DD-MM-AAAA': ({ d, m, a }) => `${d}-${m}-${a}`,
  'AAAA-MM-DD': ({ d, m, a }) => `${a}-${m}-${d}`,
  'DD/MMM/AAAA': ({ d, i, a }) => `${d}/${ABREV[i].toUpperCase()}/${a}`,
  'DD mmm AAAA': ({ d, i, a }) => `${d} ${ABREV[i]} ${a}`,
  'DD de MMMM de AAAA': ({ d, i, a }) => `${d} de ${MESES[i]} de ${a}`,
};
export const FORMATOS_DATA = Object.freeze(Object.keys(PRESETS));
export const FORMATO_PADRAO = 'DD/MM/AAAA';

// Tamanho máximo (pior caso) que o formato pode ocupar: usado para provar que o texto cabe no WhatsApp.
export const TAMANHO_MAXIMO_DATA = Math.max(...FORMATOS_DATA.map((f) => Math.max(...MESES.map((_, i) => formatarData(`2026-${String(i + 1).padStart(2, '0')}-28`, f).length))));

export function formatarData(iso, formato = FORMATO_PADRAO) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof iso === 'string' ? iso : '');
  if (!m) return '';
  const i = Number(m[2]) - 1;
  const dia = Number(m[3]);
  if (i < 0 || i > 11 || dia < 1 || dia > 31) return '';
  const f = PRESETS[formato] ?? PRESETS[FORMATO_PADRAO];
  return f({ d: m[3], m: m[2], a: m[1], i });
}
