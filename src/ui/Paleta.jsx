import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { filtrar } from './tabela.js';
import Icone from './Icone.jsx';

// Busca rápida (Ctrl+/ ou Ctrl+K): digita, setas escolhem, Enter abre, Esc fecha. Hoje navega pelas telas;
// depois ganha clientes e planos.
export default function Paleta({ itens, aoEscolher, aoFechar }) {
  const [termo, setTermo] = useState('');
  const [ativo, setAtivo] = useState(0);
  const entrada = useRef(null);
  const lista = useMemo(() => filtrar(itens, termo, (i) => `${i.rotulo} ${i.grupo}`), [itens, termo]);
  const indice = Math.min(ativo, Math.max(lista.length - 1, 0));

  useEffect(() => {
    const anterior = document.activeElement;
    entrada.current?.focus();
    return () => { if (anterior instanceof HTMLElement) anterior.focus(); };
  }, []);

  const aoTeclar = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); aoFechar(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAtivo(Math.min(indice + 1, lista.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAtivo(Math.max(indice - 1, 0)); }
    else if (e.key === 'Enter' && lista[indice]) { e.preventDefault(); aoEscolher(lista[indice]); }
    else if (e.key === 'Tab') e.preventDefault(); // o foco fica na caixa de busca
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[12vh]" onKeyDown={aoTeclar}>
      <div className="fixed inset-0 bg-overlay/60" onClick={aoFechar} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label="Busca rápida" className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-surface shadow-pop">
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-4 w-4 text-fg-subtle" aria-hidden="true" />
          <input
            ref={entrada} value={termo} onChange={(e) => { setTermo(e.target.value); setAtivo(0); }} placeholder="Ir para…" aria-label="Ir para"
            role="combobox" aria-expanded="true" aria-controls="paleta-lista" aria-activedescendant={lista[indice] ? `paleta-${lista[indice].id}` : undefined}
            className="w-full bg-transparent py-3.5 text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
          />
          <kbd className="rounded border border-line px-1.5 py-0.5 text-xs text-fg-subtle">Esc</kbd>
        </div>
        <ul id="paleta-lista" role="listbox" className="max-h-80 overflow-y-auto p-2">
          {lista.length === 0 && <li className="px-3 py-6 text-center text-sm text-fg-muted">Nada encontrado.</li>}
          {lista.map((item, i) => (
            <li key={item.id} id={`paleta-${item.id}`} role="option" aria-selected={i === indice}>
              <button type="button" tabIndex={-1} onClick={() => aoEscolher(item)} onMouseMove={() => setAtivo(i)} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${i === indice ? 'bg-primary-soft text-primary-text' : 'text-fg'}`}>
                <Icone nome={item.icone} Personalizado={item.Icone} />
                <span className="flex-1">{item.rotulo}</span>
                <span className="text-xs text-fg-subtle">{item.grupo}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
