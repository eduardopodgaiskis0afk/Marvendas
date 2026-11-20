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

// Caminho da área restrita (configurável no build: VITE_ADM_PATH). Só este módulo, carregado sob demanda, o conhece.
export const CAMINHO = (import.meta.env.VITE_ADM_PATH || '/acesso-restrito').replace(/\/+$/, '') || '/acesso-restrito';
