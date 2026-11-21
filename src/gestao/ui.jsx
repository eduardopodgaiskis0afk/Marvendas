import { Loader2, ShieldCheck } from 'lucide-react';

const entrada = 'w-full rounded-lg bg-surface border border-line-strong px-3 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors';

export function Moldura({ titulo, subtitulo, children, largo = false }) {
  return (
    <div className="min-h-screen w-full bg-bg flex flex-col items-center px-4 py-10">
      <div className={`w-full ${largo ? 'max-w-3xl' : 'max-w-sm'}`}>
        <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-full bg-primary">
          <ShieldCheck className="h-6 w-6 text-primary-fg" />
        </div>
        <h1 className="font-semibold tracking-tight text-3xl text-fg text-center">{titulo}</h1>
        {subtitulo && <p className="mt-2 text-sm text-fg-muted text-center">{subtitulo}</p>}
        <div className="mt-8">{children}</div>
      </div>
    </div>
  );
}

export function Cartao({ titulo, children }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-5">
      {titulo && <h2 className="text-fg font-medium mb-4">{titulo}</h2>}
      {children}
    </section>
  );
}

export function Campo({ rotulo, valor, aoMudar, tipo = 'text', autoComplete, inputMode, maxLength, placeholder, ajuda }) {
  const id = `c-${rotulo.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-fg mb-1.5">{rotulo}</label>
      <input
        id={id} type={tipo} value={valor} onChange={(e) => aoMudar(e.target.value)} autoComplete={autoComplete}
        inputMode={inputMode} maxLength={maxLength} placeholder={placeholder} className={entrada} spellCheck={false}
      />
      {ajuda && <p className="mt-1 text-xs text-fg-subtle">{ajuda}</p>}
    </div>
  );
}

export function Codigo({ rotulo = 'Código do aplicativo (6 dígitos)', valor, aoMudar }) {
  return <Campo rotulo={rotulo} valor={valor} aoMudar={(v) => aoMudar(v.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" />;
}

export function Botao({ children, carregando, tipo = 'submit', variante = 'primario', ...resto }) {
  const cores = variante === 'primario'
    ? 'bg-primary hover:bg-primary-hover text-primary-fg'
    : variante === 'perigo' ? 'bg-danger hover:bg-danger text-bg' : 'bg-surface-2 hover:bg-surface-2 text-fg';
  return (
    <button
      type={tipo} disabled={carregando || resto.disabled} {...resto}
      className={`flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60 disabled:cursor-not-allowed transition-colors ${cores} ${resto.className ?? ''}`}
    >
      {carregando && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export const Erro = ({ texto }) => (texto ? <p className="text-sm text-danger" role="alert">{texto}</p> : null);
export const Ok = ({ texto }) => (texto ? <p className="text-sm text-success" role="status">{texto}</p> : null);
