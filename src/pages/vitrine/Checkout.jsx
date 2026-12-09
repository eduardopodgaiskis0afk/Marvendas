import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Loader2 } from 'lucide-react';
import Header from '../../components/Header/Header.jsx';
import Footer from '../../components/Footer/Footer.jsx';
import { chamarApi } from '../../api.js';
import { formatarData } from '../../lib/datas.js';
import { formatarReais } from '../../lib/dinheiro.js';
import { planoDoHash } from '../../lib/intencao-compra.js';

// Compra do plano por quem está logado: CPF -> Pix -> acompanha o pedido. A compra vai para a conta da própria sessão
// (POST /api/assinatura/renovar): o servidor confere a sessão e usa o plano escolhido. O preço NÃO vem daqui. Esta tela nunca pede nem mostra senha.
const CLASSE = 'w-full rounded-lg bg-surface border border-line-strong px-3 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary';

export default function Checkout({ usuario }) {
  const planoId = planoDoHash(window.location.hash);
  const [cpf, setCpf] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [pedido, setPedido] = useState(null); // { pedido: { id, planoNome, ... }, pix: { copiaECola, valorCentavos } }
  const [estado, setEstado] = useState('AGUARDANDO');
  const [venceEm, setVenceEm] = useState(null);
  const [copiado, setCopiado] = useState(false);

  const enviar = async (e) => {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    setErro('');
    const r = await chamarApi('/api/assinatura/renovar', { metodo: 'POST', corpo: { planoId, cpf } }); // clicar de novo devolve a MESMA cobrança em aberto
    setEnviando(false);
    if (!r.ok) return setErro(r.dados?.erro || 'Não foi possível gerar o pagamento. Tente novamente.');
    setEstado('AGUARDANDO');
    return setPedido(r.dados);
  };

  // Enquanto o pagamento não chega, pergunta ao servidor a cada 3 s (para quando o pedido sai de AGUARDANDO).
  useEffect(() => {
    if (!pedido || estado !== 'AGUARDANDO') return undefined;
    const t = setInterval(async () => {
      const r = await chamarApi(`/api/assinatura/pedidos/${pedido.pedido.id}`);
      if (r.ok && r.dados.estado) { setEstado(r.dados.estado); setVenceEm(r.dados.venceEmDepois); }
    }, 3000);
    return () => clearInterval(t);
  }, [pedido, estado]);

  const copiar = async () => {
    try { await navigator.clipboard.writeText(pedido.pix.copiaECola); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* o texto continua visível para copiar à mão */ }
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-bg">
      <Header textoPrefixo="" textoAcao="Ir para o painel" aoClicarAcao={() => { window.location.hash = '#login'; }} />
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
              <p className="text-sm text-fg-muted">A compra será feita na conta de <strong className="text-fg">{usuario?.email}</strong>.</p>
              <div><label htmlFor="co-cpf" className="mb-1.5 block text-sm text-fg">CPF de quem vai pagar</label><input id="co-cpf" inputMode="numeric" className={CLASSE} value={cpf} onChange={(e) => setCpf(e.target.value)} maxLength={14} placeholder="000.000.000-00" /><p className="mt-1 text-xs text-fg-subtle">Exigido pelo provedor do Pix. Enviado só a ele; não fica guardado aqui.</p></div>
              {erro && <p className="text-sm text-danger" role="alert">{erro}</p>}
              <button type="submit" disabled={enviando} className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:opacity-60">
                {enviando ? <><Loader2 className="h-4 w-4 animate-spin" />Gerando Pix…</> : 'Gerar Pix'}
              </button>
            </form>
          ) : estado === 'PAGO' ? (
            <div className="text-center" role="status">
              <CheckCircle2 className="mx-auto h-10 w-10 text-success" aria-hidden="true" />
              <h1 className="mt-3 text-xl font-semibold text-fg">Pagamento confirmado!</h1>
              <p className="mt-2 text-sm text-fg-muted">{venceEm ? `Sua assinatura vale até ${formatarData(venceEm)}.` : 'Sua assinatura foi atualizada.'}</p>
              <button type="button" onClick={() => { window.location.hash = '#login'; }} className="mt-4 text-sm font-medium text-primary-text hover:underline">Ir para o painel</button>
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
              <button type="button" onClick={() => { setPedido(null); setEstado('AGUARDANDO'); }} className="mt-4 text-sm font-medium text-primary-text hover:underline">Tentar de novo</button>
            </div>
          ) : estado === 'EXPIRADO' ? (
            <div className="text-center" role="status">
              <h1 className="text-xl font-semibold text-fg">Este Pix expirou</h1>
              <button type="button" onClick={() => { setPedido(null); setEstado('AGUARDANDO'); }} className="mt-4 text-sm font-medium text-primary-text hover:underline">Gerar um novo</button>
            </div>
          ) : (
            <div className="space-y-4">
              <h1 className="text-xl font-semibold text-fg">Pague com Pix</h1>
              <p className="text-sm text-fg-muted">{pedido.pedido.planoNome}: <strong className="text-fg">{formatarReais(pedido.pix.valorCentavos)}</strong></p>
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
