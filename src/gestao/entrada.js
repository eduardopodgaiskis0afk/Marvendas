import { CAMINHO } from './api.js';
import Raiz from './Raiz.jsx';

// Ponto de entrada carregado SOB DEMANDA (import dinâmico em main.jsx, só para caminhos diferentes de "/").
// O bundle principal, o que os compradores baixam, não contém este caminho nem nenhum texto da área restrita.
export function telaRestrita(caminho) {
  const limpo = caminho.replace(/\/+$/, '') || '/';
  return limpo === CAMINHO ? Raiz : null;
}
