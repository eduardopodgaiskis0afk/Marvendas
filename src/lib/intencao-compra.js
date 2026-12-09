// Intenção de compra: guarda qual plano o visitante escolheu enquanto ele entra ou se cadastra, para voltar aos planos depois.
// Fica só na aba (sessionStorage) e guarda apenas o número do plano: nenhum dado pessoal. Quem decide o preço é sempre o servidor.
const CHAVE = 'lm7:intencao-compra';

export function guardarIntencao(planoId) {
  if (!Number.isSafeInteger(planoId) || planoId < 1) return;
  try { sessionStorage.setItem(CHAVE, String(planoId)); } catch { /* navegação privada: sem guardar, volta aos planos do mesmo jeito */ }
}

export function lerIntencao() {
  try {
    const n = Number(sessionStorage.getItem(CHAVE));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch { return null; }
}

export function limparIntencao() {
  try { sessionStorage.removeItem(CHAVE); } catch { /* nada a limpar */ }
}

// "#comprar/12" -> 12
export const planoDoHash = (hash) => { const m = /^#comprar\/(\d{1,9})$/.exec(hash ?? ''); return m ? Number(m[1]) : null; };
