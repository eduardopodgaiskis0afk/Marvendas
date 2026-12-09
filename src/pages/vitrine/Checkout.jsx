import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Copy, Loader2 } from 'lucide-react';
import Header from '../../components/Header/Header.jsx';
import Footer from '../../components/Footer/Footer.jsx';
import { chamarApi } from '../../api.js';
import { formatarReais } from '../../lib/dinheiro.js';

// Compra do plano (T17), sem login: dados -> Pix -> acompanha o pedido -> e-mail com o link para criar a própria senha.
// O preço NÃO vem daqui: o servidor usa o plano escolhido. Esta tela nunca pede nem mostra senha.
const CLASSE = 'w-full rounded-lg bg-surface border border-line-strong px-3 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary';
const novaChave = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID().replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);
const planoDoHash = (hash) => { const m = /^#comprar\/(\d{1,9})$/.exec(hash ?? ''); return m ? Number(m[1]) : null; };

export default function Checkout() {
  const planoId = planoDoHash(window.location.hash);
  const [f, setF] = useState({ nome: '', email: '', whatsapp: '', cpf: '' });
  const chave = useRef(novaChave()); // uma por tentativa de compra: reenviar o mesmo formulário não gera outra cobrança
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
    const r = await chamarApi('/api/checkout', { metodo: 'POST', corpo: { planoId, nome: f.nome, email: f.email, whatsapp: f.whatsapp, cpf: f.cpf.replace(/D/g, ''), chave: chave.current } });
    setEnviando(false);
    if (!r.ok) {
      if (r.status !== 409) chave.current = novaChave(); // nada foi cobrado: a próxima tentativa é outra
      return setErro(r.dados?.erro || 'Não foi possível gerar o pagamento. Tente novamente.');
    }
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
              <div><label htmlFor="co-cpf" className="mb-1.5 block text-sm text-fg">CPF de quem vai pagar</label><input id="co-cpf" inputMode="numeric" className={CLASSE} value={f.cpf} onChange={mudar('cpf')} maxLength={14} placeholder="000.000.000-00" /><p className="mt-1 text-xs text-fg-subtle">Exigido pelo provedor do Pix. Enviado só a ele; não fica guardado aqui.</p></div>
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
          ) : estado === 'RECUSADO' ? (
            <div className="text-center" role="status">
              <h1 className="text-xl font-semibold text-fg">Pagamento não aprovado</h1>
              <p className="mt-2 text-sm text-fg-muted">O provedor informou que este Pix não foi concluído. Nenhum valor foi confirmado.</p>
              <button type="button" onClick={() => { chave.current = novaChave(); setPedido(null); setEstado('AGUARDANDO'); }} className="mt-4 text-sm font-medium text-primary-text hover:underline">Tentar de novo</button>
            </div>
          ) : estado === 'EXPIRADO' ? (
            <div className="text-center" role="status">
              <h1 className="text-xl font-semibold text-fg">Este Pix expirou</h1>
              <button type="button" onClick={() => { chave.current = novaChave(); setPedido(null); setEstado('AGUARDANDO'); }} className="mt-4 text-sm font-medium text-primary-text hover:underline">Gerar um novo</button>
            </div>
          ) : (
            <div className="space-y-4">
              <h1 className="text-xl font-semibold text-fg">Pague com Pix</h1>
              <p className="text-sm text-fg-muted">{pedido.planoNome}: <strong className="text-fg">{formatarReais(pedido.pix.valorCentavos)}</strong></p>
              {pedido.pix.qrCodeBase64 && <img src={pedido.pix.qrCodeBase64} alt="QR Code do Pix" className="mx-auto h-56 w-56 rounded-lg bg-white p-2" />}
              <textarea readOnly aria-label="Pix copia e cola" rows={4} value={pedido.pix.copiaECola} className={`${CLASSE} font-mono text-xs`} />
              <button type="button" onClick={copiar} className="flex w-full items-center justify-center gap-2 rounded-lg border border-line-strong py-2.5 text-sm font-medium text-fg hover:bg-surface-2">
                <Copy className="h-4 w-4" aria-hidden="true" />{copiado ? 'Copiado!' : 'Copiar código Pix'}
              </button>
              <p className="flex items-center gap-2 text-sm text-fg-muted" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Pix gerado. Aguardando a confirmação do pagamento…</p>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
