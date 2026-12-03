import { useEffect, useState } from 'react';

// Retorna true quando a tela é de celular (largura menor que 640px) e acompanha a mudança (girar o aparelho, redimensionar).
export function useCelular(largura = 640) {
  const consulta = `(max-width: ${largura - 1}px)`;
  const [celular, setCelular] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(consulta).matches,
  );
  useEffect(() => {
    const m = window.matchMedia(consulta);
    const aoMudar = (e) => setCelular(e.matches);
    m.addEventListener('change', aoMudar);
    return () => m.removeEventListener('change', aoMudar);
  }, [consulta]);
  return celular;
}
