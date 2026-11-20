import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';

const raiz = createRoot(document.getElementById('root'));
const pagina = (Tela) => raiz.render(<StrictMode><Tela /></StrictMode>);

// Qualquer caminho diferente de "/" pode ser uma tela que não é do app dos compradores. O código dela só é baixado
// aqui, sob demanda (chunk separado), e se o caminho não for reconhecido mostra o app normal.
async function iniciar() {
  if (window.location.pathname !== '/') {
    try {
      const { telaRestrita } = await import('./gestao/entrada.js');
      const Tela = telaRestrita(window.location.pathname);
      if (Tela) return pagina(Tela);
    } catch {
      /* sem o módulo: segue para o app normal */
    }
  }
  return pagina(App);
}

iniciar();
