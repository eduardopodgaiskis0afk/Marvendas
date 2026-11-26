import { Inbox, Loader2 } from 'lucide-react';

// Blocos pequenos do design system: cabeçalho de página, cartão, selo, cartão de número, estado vazio, botão, aviso.

export function Pagina({ titulo, descricao, acoes, children }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{titulo}</h1>
          {descricao && <p className="mt-1 text-sm text-fg-muted">{descricao}</p>}
        </div>
        {acoes && <div className="flex flex-wrap items-center gap-2">{acoes}</div>}
      </div>
      {children}
    </div>
  );
}

export function Cartao({ titulo, descricao, acoes, children, semPadding = false }) {
  return (
    <section className="rounded-2xl border border-line bg-surface shadow-cartao">
      {(titulo || acoes) && (
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 className="font-semibold text-fg">{titulo}</h2>
            {descricao && <p className="mt-0.5 text-sm text-fg-muted">{descricao}</p>}
          </div>
          {acoes}
        </div>
      )}
      <div className={semPadding ? '' : 'p-5'}>{children}</div>
    </section>
  );
}

const TONS = {
  neutro: 'bg-surface-2 text-fg-muted',
  primario: 'bg-primary-soft text-primary-text',
  sucesso: 'bg-success-soft text-success',
  alerta: 'bg-warn-soft text-warn',
  perigo: 'bg-danger-soft text-danger',
};
export function Selo({ tom = 'neutro', children }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONS[tom] ?? TONS.neutro}`}>{children}</span>;
}

// Com `aoClicar` vira um botão (mesmo visual; foco visível; Enter/Espaço funcionam). Sem ele continua um bloco comum.
export function CartaoNumero({ rotulo, valor, Icone, tom = 'primario', detalhe, aoClicar, descricaoClique }) {
  const miolo = (
    <>
      <div className="flex items-center gap-3">
        {Icone && <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${TONS[tom] ?? TONS.primario}`}><Icone className="h-5 w-5" aria-hidden="true" /></span>}
        <p className="text-sm text-fg-muted">{rotulo}</p>
      </div>
      <p className="mt-3 text-2xl font-semibold tracking-tight text-fg">{valor}</p>
      {detalhe && <p className="mt-1 text-xs text-fg-subtle">{detalhe}</p>}
    </>
  );
  const base = 'rounded-2xl border border-line bg-surface p-5 shadow-cartao';
  if (aoClicar) {
    return (
      <button type="button" onClick={aoClicar} aria-haspopup="dialog" aria-label={descricaoClique ?? `${rotulo}: ${valor}. Abrir a lista`}
        className={`${base} w-full text-left transition-colors hover:border-primary/50 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`}>
        {miolo}
      </button>
    );
  }
  return <div className={base}>{miolo}</div>;
}

export function Vazio({ titulo, texto, Icone = Inbox, acao }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft text-primary-text"><Icone className="h-5 w-5" aria-hidden="true" /></span>
      <p className="font-medium text-fg">{titulo}</p>
      {texto && <p className="mt-1 max-w-md text-sm text-fg-muted">{texto}</p>}
      {acao && <div className="mt-4">{acao}</div>}
    </div>
  );
}

const BOTOES = {
  primario: 'bg-primary text-primary-fg hover:bg-primary-hover',
  neutro: 'border border-line-strong bg-surface text-fg hover:bg-surface-2',
  perigo: 'bg-danger text-bg hover:opacity-90',
  fantasma: 'text-fg-muted hover:bg-surface-2 hover:text-fg',
};
export function Botao({ children, variante = 'primario', carregando = false, className = '', ...resto }) {
  return (
    <button
      type="button"
      {...resto}
      disabled={carregando || resto.disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:cursor-not-allowed disabled:opacity-60 ${BOTOES[variante] ?? BOTOES.primario} ${className}`}
    >
      {carregando && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

const AVISOS = { info: 'border-primary/30 bg-primary-soft text-fg', erro: 'border-danger/40 bg-danger-soft text-fg', alerta: 'border-warn/40 bg-warn-soft text-fg', sucesso: 'border-success/40 bg-success-soft text-fg' };
export function Aviso({ tom = 'info', children }) {
  return <div role={tom === 'erro' ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-sm ${AVISOS[tom] ?? AVISOS.info}`}>{children}</div>;
}

const CAMPO = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg placeholder:text-fg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
export function Campo({ rotulo, id, ajuda, erro, className = '', ...resto }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-fg">{rotulo}</label>
      <input id={id} aria-invalid={Boolean(erro)} className={CAMPO} {...resto} />
      {ajuda && !erro && <p className="mt-1 text-xs text-fg-subtle">{ajuda}</p>}
      {erro && <p className="mt-1 text-xs text-danger">{erro}</p>}
    </div>
  );
}
