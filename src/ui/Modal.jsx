import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

const FOCAVEIS = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

// Janela modal acessível: foco preso dentro, Esc fecha, devolve o foco a quem abriu, bloqueia a rolagem do fundo.
export default function Modal({ titulo, descricao, aoFechar, children, rodape, largura = 'max-w-lg' }) {
  const idTitulo = useId();
  const caixa = useRef(null);
  // `aoFechar` costuma chegar como função NOVA a cada render (ex.: () => setAberto(false)). Se ele ficasse nas dependências do efeito
  // abaixo, cada tecla digitada re-renderizaria a tela e o efeito rodaria de novo: devolveria o foco ao botão que abriu o modal e
  // focaria o campo inicial (o Nome), jogando o que se digita para o campo errado. O efeito roda só ao ABRIR e ao FECHAR; a versão
  // mais recente de `aoFechar` fica numa ref.
  const fecharRef = useRef(aoFechar);
  useEffect(() => { fecharRef.current = aoFechar; });

  useEffect(() => {
    const anterior = document.activeElement;
    const rolagem = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const primeiro = caixa.current?.querySelector('[data-foco-inicial]') ?? caixa.current?.querySelector(FOCAVEIS);
    primeiro?.focus();

    const aoTeclar = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); fecharRef.current(); return; }
      if (e.key !== 'Tab' || !caixa.current) return;
      const itens = [...caixa.current.querySelectorAll(FOCAVEIS)];
      if (itens.length === 0) return;
      const ultimo = itens[itens.length - 1];
      const inicio = itens[0];
      if (e.shiftKey && document.activeElement === inicio) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); inicio.focus(); }
    };
    document.addEventListener('keydown', aoTeclar);
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      document.body.style.overflow = rolagem;
      if (anterior instanceof HTMLElement) anterior.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-8">
      <div className="fixed inset-0 bg-overlay/60" onClick={aoFechar} aria-hidden="true" />
      <div ref={caixa} role="dialog" aria-modal="true" aria-labelledby={idTitulo} className={`relative w-full ${largura} rounded-2xl border border-line bg-surface shadow-pop`}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div>
            <h2 id={idTitulo} className="text-lg font-semibold text-fg">{titulo}</h2>
            {descricao && <p className="mt-0.5 text-sm text-fg-muted">{descricao}</p>}
          </div>
          <button type="button" onClick={aoFechar} aria-label="Fechar" className="rounded-lg p-1.5 text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-5">{children}</div>
        {rodape && <div className="flex flex-wrap justify-end gap-3 border-t border-line px-6 py-4">{rodape}</div>}
      </div>
    </div>
  );
}
