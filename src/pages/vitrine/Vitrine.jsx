import { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import Header from '../../components/Header/Header.jsx';
import Footer from '../../components/Footer/Footer.jsx';
import { chamarApi } from '../../api.js';
import { formatarReais } from '../../lib/dinheiro.js';

// Vitrine pública: planos ativos, "como funciona" e funcionalidades. Sem login. Tudo vem do servidor (só o que é público).
const duracao = (p) => `${p.duracaoQtd} ${p.duracaoUnidade === 'MESES' ? (p.duracaoQtd === 1 ? 'mês' : 'meses') : (p.duracaoQtd === 1 ? 'dia' : 'dias')}`;

export default function Vitrine() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true;
    chamarApi('/api/vitrine').then(({ ok, dados: d }) => { if (!vivo) return; if (ok) setDados(d); else setErro('Não foi possível carregar os planos agora. Tente novamente em instantes.'); });
    return () => { vivo = false; };
  }, []);
  const ir = (hash) => () => { window.location.hash = hash; };

  return (
    <div className="min-h-screen w-full flex flex-col bg-bg">
      <Header textoPrefixo="Já tem conta? " textoAcao="Entrar" aoClicarAcao={ir('#login')} />
      <main className="flex-1 px-6 py-14">
        <div className="mx-auto max-w-5xl">
          <h1 className="text-center text-4xl font-semibold tracking-tight text-fg">Cobre seus clientes sem esforço</h1>
          <p className="mx-auto mt-3 max-w-2xl text-center text-fg-muted">Vencimentos do jeito de cada cliente, avisos automáticos por WhatsApp e o dinheiro direto na sua conta.</p>

          {erro && <p className="mt-10 text-center text-sm text-danger" role="alert">{erro}</p>}
          {!erro && !dados && <p className="mt-10 text-center text-sm text-fg-muted" role="status"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Carregando planos…</p>}

          {dados && (
            <>
              <section aria-labelledby="titulo-planos" className="mt-12">
                <h2 id="titulo-planos" className="sr-only">Planos</h2>
                {dados.planos.length === 0 ? (
                  <p className="rounded-2xl border border-line bg-surface p-8 text-center text-fg-muted">Os planos serão divulgados em breve. Fale com a gente para contratar.</p>
                ) : (
                  <ul className={`grid gap-6 ${dados.planos.length === 1 ? 'max-w-sm mx-auto' : dados.planos.length === 2 ? 'sm:grid-cols-2 max-w-3xl mx-auto' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
                    {dados.planos.map((p) => (
                      <li key={p.id} className="flex flex-col rounded-2xl border border-line bg-surface p-6 shadow-cartao">
                        <h3 className="text-lg font-semibold text-fg">{p.nome}</h3>
                        {p.descricao && <p className="mt-1 text-sm text-fg-muted">{p.descricao}</p>}
                        <p className="mt-5 flex items-baseline gap-2"><span className="text-3xl font-semibold tracking-tight text-fg">{p.precoCentavos === 0 ? 'Grátis' : formatarReais(p.precoCentavos)}</span><span className="text-sm text-fg-muted">por {duracao(p)}</span></p>
                        <ul className="mt-5 space-y-2 text-sm text-fg">
                          <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{p.limiteClientes === null ? 'Clientes ilimitados' : `Até ${p.limiteClientes} clientes`}</li>
                          {p.funcionalidades.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{f}</li>)}
                        </ul>
                        <button type="button" onClick={ir(`#comprar/${p.id}`)} className="mt-6 w-full rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg transition-colors hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2">Quero este plano</button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="titulo-como" className="mt-20">
                <h2 id="titulo-como" className="text-center text-2xl font-semibold tracking-tight text-fg">Como funciona</h2>
                <ol className="mx-auto mt-8 grid max-w-4xl gap-5 sm:grid-cols-2">
                  {dados.comoFunciona.map((p, i) => (
                    <li key={p.titulo} className="flex gap-4 rounded-2xl border border-line bg-surface p-5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary-text">{i + 1}</span>
                      <div><h3 className="font-medium text-fg">{p.titulo}</h3><p className="mt-1 text-sm text-fg-muted">{p.texto}</p></div>
                    </li>
                  ))}
                </ol>
              </section>

              <section aria-labelledby="titulo-func" className="mt-20">
                <h2 id="titulo-func" className="text-center text-2xl font-semibold tracking-tight text-fg">Em todos os planos</h2>
                <ul className="mx-auto mt-8 grid max-w-3xl gap-3 sm:grid-cols-2">
                  {dados.funcionalidades.map((f) => <li key={f} className="flex gap-2 text-sm text-fg"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{f}</li>)}
                </ul>
              </section>
            </>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
