import { Zap } from 'lucide-react';

export default function Header({
  nomeMarca = 'Recarga',
  textoPrefixo = 'Não tem conta? ',
  textoAcao = 'Criar conta',
  aoClicarAcao = () => {
    window.location.hash = '#cadastro';
  },
  mostrarAcao = true,
}) {
  return (
    <header className="w-full border-b border-line bg-surface">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary">
            <Zap className="h-4 w-4 text-primary-fg" />
          </span>
          <span className="text-fg font-semibold text-lg">{nomeMarca}</span>
        </div>

        {mostrarAcao && (
          <p className="text-sm text-fg-muted">
            <span className="hidden sm:inline">{textoPrefixo}</span>
            <button
              type="button"
              onClick={aoClicarAcao}
              className="text-primary-text hover:text-primary-text font-medium transition-colors"
            >
              {textoAcao}
            </button>
          </p>
        )}
      </div>
    </header>
  );
}