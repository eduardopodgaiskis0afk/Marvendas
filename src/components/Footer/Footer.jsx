// Rodapé das telas de entrada. Só o que existe de verdade: sem links "Privacidade/Termos/Ajuda" apontando para "#"
// (eles voltam quando as páginas existirem).
export default function Footer({ nomeMarca = 'Recarga' }) {
  const anoAtual = new Date().getFullYear();

  return (
    <footer className="w-full border-t border-line bg-surface">
      <div className="mx-auto max-w-5xl px-6 py-6 text-center">
        <p className="text-sm text-fg-subtle">© {anoAtual} {nomeMarca}. Todos os direitos reservados.</p>
      </div>
    </footer>
  );
}
