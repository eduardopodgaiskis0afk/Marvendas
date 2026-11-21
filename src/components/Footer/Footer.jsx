export default function Footer({ nomeMarca = 'Recarga' }) {
  const anoAtual = new Date().getFullYear();
 
  return (
    <footer className="w-full border-t border-line bg-surface">
      <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-3 px-6 py-6 sm:flex-row">
        <p className="text-sm text-fg-subtle">
          © {anoAtual} {nomeMarca}. Todos os direitos reservados.
        </p>
 
        <nav className="flex items-center gap-5 text-sm text-fg-muted">
          <a href="#" className="hover:text-fg transition-colors">
            Privacidade
          </a>
          <a href="#" className="hover:text-fg transition-colors">
            Termos
          </a>
          <a href="#" className="hover:text-fg transition-colors">
            Ajuda
          </a>
        </nav>
      </div>
    </footer>
  );
}