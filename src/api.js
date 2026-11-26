// Chamada padrão à API: mesma origem (cookie de sessão), JSON, erro de rede tratado.
// Se o servidor responder 401 (sessão expirou/foi revogada), avisa o App para voltar ao login.
export async function chamarApi(caminho, { metodo = 'GET', corpo } = {}) {
  let resposta;
  try {
    resposta = await fetch(caminho, {
      method: metodo,
      credentials: 'same-origin',
      headers: corpo === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
  } catch {
    return { ok: false, status: 0, dados: { erro: 'Não foi possível conectar ao servidor. Tente novamente.' } };
  }

  if (resposta.status === 401) window.dispatchEvent(new Event('sessao-expirada'));
  if (resposta.status === 402) window.dispatchEvent(new Event('assinatura-inativa')); // conta pendente/desativada: o painel mostra a tela de renovação

  let dados;
  try {
    const texto = await resposta.text();
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = null; // resposta que não é JSON (ex.: erro de proxy)
  }
  return { ok: resposta.ok, status: resposta.status, dados };
}
