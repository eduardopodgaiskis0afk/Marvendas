// Cliente HTTP da área restrita. Mesma origem + cookie HttpOnly (o JavaScript nunca enxerga a sessão).
// Nunca devolve exceção: sempre { ok, status, dados }.
export async function chamar(metodo, caminho, corpo) {
  try {
    const resposta = await fetch(`/api/adm${caminho}`, {
      method: metodo,
      credentials: 'same-origin',
      headers: corpo === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await resposta.text();
    let dados = {};
    try { dados = texto ? JSON.parse(texto) : {}; } catch { dados = {}; }
    return { ok: resposta.ok, status: resposta.status, dados };
  } catch {
    return { ok: false, status: 0, dados: { erro: 'Não foi possível conectar ao servidor. Tente novamente.' } };
  }
}

// Troca o bilhete (60 s, uso único) por uma sessão no ambiente de uso próprio. Esta rota é do app dos compradores.
export async function entrarNoApp(bilhete) {
  try {
    const r = await fetch('/api/ponte/entrar', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bilhete }) });
    const dados = await r.json().catch(() => ({}));
    return { ok: r.ok, dados };
  } catch {
    return { ok: false, dados: { erro: 'Não foi possível conectar ao servidor.' } };
  }
}

// Caminho da área restrita (configurável no build: VITE_ADM_PATH). Só este módulo, carregado sob demanda, o conhece.
export const CAMINHO = (import.meta.env.VITE_ADM_PATH || '/acesso-restrito').replace(/\/+$/, '') || '/acesso-restrito';
