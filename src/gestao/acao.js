import { useState } from 'react';

// Estado de formulário com chamada assíncrona: devolve { carregando, erro, ok, executar }
export function useAcao() {
  const [estado, setEstado] = useState({ carregando: false, erro: '', ok: '' });
  const executar = async (fn) => {
    setEstado({ carregando: true, erro: '', ok: '' });
    const r = await fn();
    setEstado({ carregando: false, erro: r?.erro ?? '', ok: r?.ok ?? '' });
    return r;
  };
  return { ...estado, executar, limpar: () => setEstado({ carregando: false, erro: '', ok: '' }) };
}
