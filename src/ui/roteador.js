import { useSyncExternalStore } from 'react';
import { alvoDe, relativoDe } from './caminho.js';

// Roteador mínimo por caminho (History API). O caminho vem sempre de caminhoSeguro: nunca sai do site.
// `prefixo` permite montar o MESMO painel sob outro caminho-base (ex.: "/area"): as telas continuam pensando em
// "/clientes", e o roteador soma/remove o prefixo. Sem prefixo (compradores) nada muda.
const EVENTO = 'caminho-mudou';
let prefixo = '';

export function definirPrefixo(novo) {
  prefixo = novo && novo !== '/' ? novo.replace(/\/+$/, '') : '';
}

const assinar = (aviso) => {
  window.addEventListener('popstate', aviso);
  window.addEventListener(EVENTO, aviso);
  return () => { window.removeEventListener('popstate', aviso); window.removeEventListener(EVENTO, aviso); };
};

// Caminho atual SEM o prefixo ("/clientes"); "/" quando está exatamente no prefixo.
const lerCaminho = () => relativoDe(window.location.pathname, prefixo);

export const useCaminho = () => useSyncExternalStore(assinar, lerCaminho, () => '/');

export function irPara(destino) {
  const alvo = alvoDe(destino, prefixo);
  if (alvo !== window.location.pathname) {
    window.history.pushState(null, '', alvo);
    window.dispatchEvent(new Event(EVENTO));
  }
  window.scrollTo(0, 0);
}
