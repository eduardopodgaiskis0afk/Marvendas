// Dias até uma data AAAA-MM-DD (hoje em São Paulo = 0; passado = negativo). null se não houver data.
export function diasAte(data, agora = new Date()) {
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return null;
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
  const t = (s) => { const [a, m, d] = s.split('-').map(Number); return Date.UTC(a, m - 1, d); };
  return Math.round((t(data) - t(hoje)) / 86_400_000);
}
