import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Loader2 } from 'lucide-react';
import Header from '../../components/Header/Header.jsx';
import Footer from '../../components/Footer/Footer.jsx';
import { chamarApi } from '../../api.js';
import { formatarReais } from '../../lib/dinheiro.js';

// Compra do plano (T17), sem login: dados -> Pix -> acompanha o pedido -> e-mail com o link para criar a própria senha.
// O preço NÃO vem daqui: o servidor usa o plano escolhido. Esta tela nunca pede nem mostra senha.
const CLASSE = 'w-full rounded-lg bg-surface border border-line-strong px-3 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary';
const planoDoHash = (hash) => { const m = /^#comprar\/(\d{1,9})$/.exec(hash ?? ''); return m ? Number(m[1]) : null; };

export default function Checkout() {
  const planoId = planoDoHash(window.location.hash);
  const [f, setF] = useState({ nome: '', email: '', whatsapp: '' });
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [pedido, setPedido] = useState(null); // { pedido, pix, planoNome }
  const [estado, setEstado] = useState('AGUARDANDO');
  const [copiado, setCopiado] = useState(false);
  const mudar = (k) => (e) => setF((a) => ({ ...a, [k]: e.target.value }));

  const enviar = async (e) => {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    setErro('');
    const r = await chamarApi('/api/checkout', { metodo: 'POST', corpo: { planoId, nome: f.nome, email: f.email, whatsapp: f.whatsapp } });
    setEnviando(false);
    if (!r.ok) return setErro(r.dados?.erro || 'Não foi possível criar o pedido. Tente novamente.');
    return setPedido(r.dados);
  };

  // Enquanto o pagamento não chega, pergunta ao servidor a cada 3 s (para quando o pedido sai de AGUARDANDO).
  useEffect(() => {
    if (!pedido || estado !== 'AGUARDANDO') return undefined;
    const t = setInterval(async () => {
      const r = await chamarApi(`/api/checkout/pedido/${pedido.pedido}`);
      if (r.ok && r.dados.estado) setEstado(r.dados.estado);
    }, 3000);
    return () => clearInterval(t);
  }, [pedido, estado]);

  const copiar = async () => {
    try { await navigator.clipboard.writeText(pedido.pix.copiaECola); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* o texto continua visível para copiar à mão */ }
  };
  const simular = async () => { await chamarApi(`/api/checkout/pedido/${pedido.pedido}/simular-pagamento`, { metodo: 'POST', corpo: {} }); };

  return (
    <div className="min-h-screen w-full flex flex-col bg-bg">
      <Header textoPrefixo="Já tem conta? " textoAcao="Entrar" aoClicarAcao={() => { window.location.hash = '#login'; }} />
      <main className="flex-1 px-6 py-12">
        <div className="mx-auto w-full max-w-md rounded-2xl border border-line bg-surface p-8 shadow-cartao">
          {planoId === null ? (
            <div className="text-center">
              <h1 className="text-xl font-semibold text-fg">Escolha um plano</h1>
              <button type="button" onClick={() => { window.location.hash = '#planos'; }} className="mt-4 text-sm font-medium text-primary-text hover:underline">Ver planos</button>
            </div>
          ) : !pedido ? (
            <form onSubmit={enviar} className="space-y-4" noValidate>
              <h1 className="text-xl font-semibold text-fg">Seus dados</h1>
              <p className="text-sm text-fg-muted">Depois do pagamento, enviamos um e-mail para você criar a sua senha. Ninguém além de você a conhece.</p>
              <div><label htmlFor="co-nome" className="mb-1.5 block text-sm text-fg">Nome</label><input id="co-nome" className={CLASSE} value={f.nome} onChange={mudar('nome')} maxLength={100} autoComplete="name" /></div>
              <div><label htmlFor="co-email" className="mb-1.5 block text-sm text-fg">E-mail</label><input id="co-email" type="email" className={CLASSE} value={f.email} onChange={mudar('email')} maxLength={254} autoComplete="email" /></div>
              <div><label htmlFor="co-whats" className="mb-1.5 block text-sm text-fg">WhatsApp (com DDD)</label><input id="co-whats" inputMode="tel" className={CLASSE} value={f.whatsapp} onChange={mudar('whatsapp')} maxLength={20} placeholder="(11) 91234-5678" autoComplete="tel" /></div>
              {erro && <p className="text-sm text-danger" role="alert">{erro}</p>}
              <button type="submit" disabled={enviando} className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:opacity-60">
                {enviando ? <><Loader2 className="h-4 w-4 animate-spin" />Gerando Pix…</> : 'Gerar Pix'}
              </button>
            </form>
          ) : estado === 'PAGO' ? (
            <div className="text-center" role="status">
              <CheckCircle2 className="mx-auto h-10 w-10 text-success" aria-hidden="true" />
              <h1 className="mt-3 text-xl font-semibold text-fg">Pagamento confirmado!</h1>
              <p className="mt-2 text-sm text-fg-muted">Enviamos um e-mail com o link para você criar a sua senha. Se não chegar em alguns minutos, olhe o spam.</p>
            </div>
          ) : estado === 'EM_ANALISE' ? (
            <div className="text-center" role="status">
              <h1 className="text-xl font-semibold text-fg">Pagamento em análise</h1>
              <p className="mt-2 text-sm text-fg-muted">Recebemos o seu pagamento e vamos conferir. Você será avisado por e-mail.</p>
            </div>
          ) : estado === 'EXPIRADO' ? (
            <div className="text-center" role="status">
              <h1 className="text-xl font-semibold text-fg">Este Pix expirou</h1>
              <button type="button" onClick={() => { setPedido(null); setEstado('AGUARDANDO'); }} className="mt-4 text-sm font-medium text-primary-text hover:underline">Gerar um novo</button>
            </div>
          ) : (
            <div className="space-y-4">
              <h1 className="text-xl font-semibold text-fg">Pague com Pix</h1>
              <p className="text-sm text-fg-muted">{pedido.planoNome}: <strong className="text-fg">{formatarReais(pedido.pix.valorCentavos)}</strong></p>
              <textarea readOnly aria-label="Pix copia e cola" rows={4} value={pedido.pix.copiaECola} className={`${CLASSE} font-mono text-xs`} />
              <button type="button" onClick={copiar} className="flex w-full items-center justify-center gap-2 rounded-lg border border-line-strong py-2.5 text-sm font-medium text-fg hover:bg-surface-2">
                <Copy className="h-4 w-4" aria-hidden="true" />{copiado ? 'Copiado!' : 'Copiar código Pix'}
              </button>
              <p className="flex items-center gap-2 text-sm text-fg-muted" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Aguardando o pagamento…</p>
              {import.meta.env.DEV && <button type="button" onClick={simular} className="w-full rounded-lg border border-dashed border-warn py-2 text-xs text-warn">Teste: simular pagamento</button>}
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
