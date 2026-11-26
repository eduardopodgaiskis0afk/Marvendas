import { useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import Header from '../../../components/Header/Header.jsx';
import Footer from '../../../components/Footer/Footer.jsx';
import { chamarApi } from '../../../api.js';

// Cancelamento de uma troca do e-mail de acesso, pelo link recebido no e-mail ANTIGO. O token vem no fragmento (#cancelar-troca/…):
// não vai a servidores nem ao Referer; é lido uma vez e removido da barra de endereço.
function lerToken() {
  const m = /^#cancelar-troca\/([A-Za-z0-9_-]{20,100})$/.exec(window.location.hash);
  if (m) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return m ? m[1] : null;
}

export default function CancelarTroca() {
  const [token] = useState(lerToken);
  const [estado, setEstado] = useState('INICIAL'); // INICIAL | ENVIANDO | FEITO | ERRO
  const [erro, setErro] = useState('');

  const cancelar = async () => {
    setEstado('ENVIANDO');
    const r = await chamarApi('/api/troca-email/cancelar', { metodo: 'POST', corpo: { token } });
    if (r.ok) return setEstado('FEITO');
    setErro(r.dados?.erro || 'Não foi possível cancelar agora.');
    return setEstado('ERRO');
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-bg">
      <Header mostrarAcao={false} />
      <main className="flex-1 px-6 py-12">
        <div className="mx-auto w-full max-w-md rounded-2xl border border-line bg-surface p-8 shadow-cartao text-center">
          {estado === 'FEITO' ? (
            <div role="status">
              <CheckCircle2 className="mx-auto h-10 w-10 text-success" aria-hidden="true" />
              <h1 className="mt-3 text-xl font-semibold text-fg">Troca cancelada</h1>
              <p className="mt-2 text-sm text-fg-muted">O e-mail de acesso da sua conta continua o mesmo. Se você não reconhece o pedido, avise o suporte.</p>
            </div>
          ) : !token || estado === 'ERRO' ? (
            <div role="alert">
              <h1 className="text-xl font-semibold text-fg">Link inválido</h1>
              <p className="mt-2 text-sm text-fg-muted">{erro || 'Este link é inválido ou a troca já foi resolvida.'}</p>
            </div>
          ) : (
            <div>
              <h1 className="text-xl font-semibold text-fg">Cancelar a troca do e-mail?</h1>
              <p className="mt-2 text-sm text-fg-muted">Alguém pediu para trocar o e-mail de acesso da sua conta. Se não foi você, cancele agora.</p>
              <button type="button" onClick={cancelar} disabled={estado === 'ENVIANDO'} className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover disabled:opacity-60">
                {estado === 'ENVIANDO' ? <><Loader2 className="h-4 w-4 animate-spin" />Cancelando…</> : 'Cancelar a troca'}
              </button>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
