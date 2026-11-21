import { useState } from 'react';

// Tema claro (padrão) ou escuro. A escolha fica só no navegador (conveniência; nunca decide acesso).
const CHAVE = 'tema';

export function temaSalvo() {
  try { return localStorage.getItem(CHAVE) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}

export function aplicarTema(tema) {
  document.documentElement.dataset.theme = tema === 'dark' ? 'dark' : 'light';
  try { localStorage.setItem(CHAVE, tema === 'dark' ? 'dark' : 'light'); } catch { /* sem armazenamento: vale só nesta aba */ }
}

export function useTema() {
  const [tema, setTema] = useState(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));
  const alternar = () => {
    const novo = tema === 'dark' ? 'light' : 'dark';
    aplicarTema(novo);
    setTema(novo);
  };
  return { tema, alternar };
}
