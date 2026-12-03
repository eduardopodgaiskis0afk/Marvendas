export default function Footer({ nomeMarca = 'Recarga' }) {
  const anoAtual = new Date().getFullYear();

  return (
    <footer className="w-full border-t border-transparent bg-transparent">
      <div className="mx-auto max-w-5xl px-6 py-6 text-center">
        <p className="text-sm text-slate-300">© {anoAtual} {nomeMarca}. Todos os direitos reservados.</p>
      </div>
    </footer>
  );
}