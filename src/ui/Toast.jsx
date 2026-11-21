import { useCallback, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react';
import { ToastContexto } from './toast.js';

const ICONES = { sucesso: CheckCircle2, erro: CircleAlert, info: Info };
const COR = { sucesso: 'text-success', erro: 'text-danger', info: 'text-primary-text' };

// Avisos rápidos (somem em 5 s). Região "aria-live": leitores de tela anunciam sem roubar o foco.
export default function ToastProvider({ children }) {
  const [itens, setItens] = useState([]);
  const proximo = useRef(1);

  const remover = useCallback((id) => setItens((l) => l.filter((i) => i.id !== id)), []);
  const avisar = useCallback((texto, tom = 'info') => {
    const id = proximo.current++;
    setItens((l) => [...l.slice(-3), { id, texto: String(texto).slice(0, 240), tom }]);
    setTimeout(() => remover(id), 5000);
  }, [remover]);

  return (
    <ToastContexto.Provider value={avisar}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
        {itens.map((i) => {
          const Icone = ICONES[i.tom] ?? Info;
          return (
            <div key={i.id} className="pointer-events-auto flex items-start gap-3 rounded-xl border border-line bg-surface p-3 shadow-pop">
              <Icone className={`mt-0.5 h-5 w-5 shrink-0 ${COR[i.tom] ?? COR.info}`} aria-hidden="true" />
              <p className="flex-1 text-sm text-fg">{i.texto}</p>
              <button type="button" onClick={() => remover(i.id)} aria-label="Dispensar aviso" className="text-fg-subtle hover:text-fg"><X className="h-4 w-4" /></button>
            </div>
          );
        })}
      </div>
    </ToastContexto.Provider>
  );
}
