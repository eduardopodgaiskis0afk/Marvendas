import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { CAMINHOS_DO_PAINEL } from './painel/menu.js';
import { casar } from './ui/caminho.js';
import { temaSalvo } from './ui/tema.js';
import BannerCookies from './ui/BannerCookies.jsx';
import './index.css';

document.documentElement.dataset.theme = temaSalvo(); // antes de desenhar: sem piscar o tema errado

const raiz = createRoot(document.getElementById('root'));
const pagina = (Tela) => raiz.render(<StrictMode><Tela /><BannerCookies /></StrictMode>);

// Caminhos que NÃO são telas do painel (nem "/") podem ser de outra área. O código dela só é baixado aqui, sob
// demanda (chunk separado); se o caminho não for reconhecido mostra o app normal. Quem usa só o painel dos
// compradores nunca baixa esse módulo.
async function iniciar() {
  const caminho = window.location.pathname;
  // O5: página pública de pagamento do cliente final (chunk próprio; não carrega o painel nem a área restrita)
  const pagamento = /^\/p\/([A-Za-z0-9_-]{43})$/.exec(caminho);
  if (pagamento) {
    const { default: PaginaPagamento } = await import('./publico/PaginaPagamento.jsx');
    return raiz.render(<StrictMode><PaginaPagamento token={pagamento[1]} /><BannerCookies /></StrictMode>);
  }
  if (caminho !== '/' && casar(caminho, CAMINHOS_DO_PAINEL) === null) {
    try {
      const { telaRestrita } = await import('./gestao/entrada.js');
      const Tela = telaRestrita(caminho);
      if (Tela) return pagina(Tela);
    } catch {
      /* sem o módulo: segue para o app normal */
    }
  }
  return pagina(App);
}

iniciar();
