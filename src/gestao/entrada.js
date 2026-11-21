import { CAMINHO } from './api.js';
import Raiz from './Raiz.jsx';

// Ponto de entrada carregado SOB DEMANDA (import dinâmico em main.jsx, só para caminhos que não são telas do painel).
// O bundle principal, o que os compradores baixam, não contém este caminho nem nenhum texto da área restrita.
// Vale o caminho-base e tudo abaixo dele (o painel do Super Admin monta as telas sob o prefixo).
export function telaRestrita(caminho) {
  const limpo = caminho.replace(/\/+$/, '') || '/';
  return limpo === CAMINHO || limpo.startsWith(`${CAMINHO}/`) ? Raiz : null;
}
