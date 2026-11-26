import { useCallback, useEffect, useState } from 'react';
import { chamarApi } from '../api.js';

// Carrega o que a tela precisa. Também serve à tela "conta inativa" (admin).
export function useAssinatura(ativo = true) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(async () => {
    if (!ativo) return;
    const r = await chamarApi('/api/assinatura');
    if (r.ok) { setDados(r.dados); setErro(''); } else setErro(r.dados?.erro || 'Não foi possível carregar a assinatura.');
  }, [ativo]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);
  return { dados, erro, carregar };
}
