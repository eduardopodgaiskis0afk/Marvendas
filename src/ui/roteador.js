import { useSyncExternalStore } from 'react';
import { caminhoSeguro } from './caminho.js';

// Roteador mínimo por caminho (History API). O caminho vem sempre de caminhoSeguro: nunca sai do site.
const EVENTO = 'caminho-mudou';
const assinar = (aviso) => {
  window.addEventListener('popstate', aviso);
  window.addEventListener(EVENTO, aviso);
  return () => { window.removeEventListener('popstate', aviso); window.removeEventListener(EVENTO, aviso); };
};
const lerCaminho = () => window.location.pathname;

export const useCaminho = () => useSyncExternalStore(assinar, lerCaminho, () => '/');

export function irPara(destino) {
  const caminho = caminhoSeguro(destino);
  if (caminho !== lerCaminho()) {
    window.history.pushState(null, '', caminho);
    window.dispatchEvent(new Event(EVENTO));
  }
  window.scrollTo(0, 0);
}
