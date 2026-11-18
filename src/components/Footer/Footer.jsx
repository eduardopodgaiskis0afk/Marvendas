export default function Footer({ nomeMarca = 'Recarga' }) {
  const anoAtual = new Date().getFullYear();
 
  return (
    <footer className="w-full border-t border-slate-800 bg-slate-950">
      <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-3 px-6 py-6 sm:flex-row">
        <p className="text-sm text-slate-500">
          © {anoAtual} {nomeMarca}. Todos os direitos reservados.
        </p>
 
        <nav className="flex items-center gap-5 text-sm text-slate-400">
          <a href="#" className="hover:text-slate-200 transition-colors">
            Privacidade
          </a>
          <a href="#" className="hover:text-slate-200 transition-colors">
            Termos
          </a>
          <a href="#" className="hover:text-slate-200 transition-colors">
            Ajuda
          </a>
        </nav>
      </div>
    </footer>
  );
}