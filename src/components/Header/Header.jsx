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
    <header className="w-full border-b border-slate-800 bg-slate-950">
      <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600">
            <Zap className="h-4 w-4 text-white" />
          </span>
          <span className="text-white font-semibold text-lg">{nomeMarca}</span>
        </div>

        {mostrarAcao && (
          <p className="text-sm text-slate-400">
            <span className="hidden sm:inline">{textoPrefixo}</span>
            <button
              type="button"
              onClick={aoClicarAcao}
              className="text-violet-300 hover:text-violet-200 font-medium transition-colors"
            >
              {textoAcao}
            </button>
          </p>
        )}
      </div>
    </header>
  );
}