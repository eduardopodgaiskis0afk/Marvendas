export default function Header({
  textoPrefixo = 'Não tem conta? ',
  textoAcao = 'Criar conta',
  aoClicarAcao = () => {
    window.location.hash = '#cadastro';
  },
  mostrarAcao = true,
}) {
  return (
    <header className="w-full border-b border-transparent bg-transparent">
      <div className="mx-auto flex max-w-5xl items-center justify-end px-6 py-4">
        {mostrarAcao && (
          <p className="text-sm text-slate-300">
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