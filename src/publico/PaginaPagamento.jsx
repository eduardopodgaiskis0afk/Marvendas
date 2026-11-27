import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, QrCode } from 'lucide-react';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';

// O5: página PÚBLICA de pagamento (/p/:token), aberta pelo cliente final a partir da mensagem. Sem login e sem nada do painel.
// Modo manual: mostra a chave Pix da empresa. Modo automático: "Gerar Pix" pede o Pix ao banco da empresa NA HORA (o servidor
// reaproveita o Pix ainda válido). Se o banco não está configurado, diz isso com clareza: nada é simulado.
async function pedir(caminho, metodo = 'GET') {
  try {
    const r = await fetch(caminho, { method: metodo, headers: { Accept: 'application/json' }, credentials: 'omit' });
    const dados = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, dados };
  } catch {
    return { ok: false, status: 0, dados: { erro: 'Não foi possível conectar. Verifique a internet e tente de novo.' } };
  }
}

function Copiar({ texto, rotulo }) {
  const [feito, setFeito] = useState(false);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(texto); setFeito(true); setTimeout(() => setFeito(false), 2500); } catch { window.prompt('Copie:', texto); }
  };
  return (
    <button type="button" onClick={copiar} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
      {feito ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{feito ? 'Copiado' : rotulo}
    </button>
  );
}

const Caixa = ({ children }) => <div className="rounded-xl border border-line bg-surface-2 p-4 text-sm text-fg">{children}</div>;

export default function PaginaPagamento({ token }) {
  const [p, setP] = useState(null);
  const [erro, setErro] = useState('');
  const [gerando, setGerando] = useState(false);
  const [erroPix, setErroPix] = useState('');

  const carregar = useCallback(async () => {
    const r = await pedir(`/api/p/${encodeURIComponent(token)}`);
    if (r.ok) { setP(r.dados); setErro(''); } else setErro(r.status === 404 ? 'Este link de pagamento não existe ou não é mais válido. Peça um novo link para a empresa.' : r.dados?.erro || 'Não foi possível abrir a cobrança.');
  }, [token]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { document.title = p?.empresa ? `Pagamento · ${p.empresa}` : 'Pagamento'; }, [p?.empresa]);

  const gerar = async () => {
    setGerando(true); setErroPix('');
    const r = await pedir(`/api/p/${encodeURIComponent(token)}/pix`, 'POST');
    setGerando(false);
    if (r.ok) setP((atual) => ({ ...atual, pix: r.dados.pix })); else setErroPix(r.dados?.erro || 'Não foi possível gerar o Pix agora.');
  };

  return (
    <main className="min-h-screen bg-bg px-4 py-10 text-fg">
      <div className="mx-auto max-w-md space-y-5">
        {erro && <div role="alert" className="rounded-xl border border-danger/40 bg-danger-soft p-4 text-sm">{erro}</div>}
        {!erro && !p && <p className="text-sm text-fg-muted" role="status">Carregando…</p>}
        {p && (
          <section className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-sm" aria-labelledby="titulo-pagamento">
            <header className="space-y-1">
              <p className="text-sm text-fg-muted">{p.empresa || 'Pagamento'}</p>
              <h1 id="titulo-pagamento" className="text-xl font-semibold">{p.cliente ? `Olá, ${p.cliente}!` : 'Olá!'}</h1>
            </header>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              {p.servico && <div className="col-span-2"><dt className="text-fg-muted">Serviço</dt><dd className="font-medium">{p.servico}</dd></div>}
              <div><dt className="text-fg-muted">Valor</dt><dd className="text-lg font-semibold tabular-nums">{formatarReais(p.valorCentavos)}</dd></div>
              <div><dt className="text-fg-muted">Vencimento</dt><dd className="font-medium">{formatarData(p.vencimento)}</dd></div>
            </dl>

            {p.estado === 'PAGA' && <Caixa><strong className="text-success">Pagamento confirmado.</strong> Obrigado!</Caixa>}
            {p.estado === 'INDISPONIVEL' && <Caixa>Esta cobrança não está mais disponível para pagamento. Fale com a empresa.</Caixa>}

            {p.estado === 'PENDENTE' && p.modo === 'MANUAL' && (
              p.chavePix ? (
                <div className="space-y-3">
                  <p className="text-sm">Pague pelo Pix usando a chave da empresa:</p>
                  <Caixa><span className="break-all font-mono">{p.chavePix}</span></Caixa>
                  <Copiar texto={p.chavePix} rotulo="Copiar chave Pix" />
                  <p className="text-xs text-fg-muted">Confira o valor acima ao pagar. Depois, se a empresa pedir, envie o comprovante para ela.</p>
                </div>
              ) : <Caixa>A empresa ainda não informou a chave Pix. Fale com ela para pagar.</Caixa>
            )}

            {p.estado === 'PENDENTE' && p.modo === 'AUTOMATICO' && !p.automaticoConfigurado && (
              <Caixa>O pagamento automático desta empresa ainda não está configurado. Fale com a empresa para pagar.</Caixa>
            )}

            {p.estado === 'PENDENTE' && p.modo === 'AUTOMATICO' && p.automaticoConfigurado && (
              p.pix ? (
                <div className="space-y-3">
                  {p.pix.imagemQr && <img src={p.pix.imagemQr} alt="QR Code do Pix" className="mx-auto h-56 w-56 bg-white p-2" />}
                  <p className="text-sm">Pix copia e cola:</p>
                  <Caixa><span className="break-all font-mono text-xs">{p.pix.copiaECola}</span></Caixa>
                  <div className="flex flex-wrap gap-2">
                    <Copiar texto={p.pix.copiaECola} rotulo="Copiar código Pix" />
                    <button type="button" onClick={carregar} className="rounded-lg border border-line px-4 py-2.5 text-sm font-medium hover:bg-surface-2">Já paguei</button>
                  </div>
                  <p className="text-xs text-fg-muted">Válido até {new Date(p.pix.expiraEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}. A confirmação chega sozinha depois do pagamento.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <button type="button" onClick={gerar} disabled={gerando} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60">
                    <QrCode className="h-4 w-4" aria-hidden="true" />{gerando ? 'Gerando o Pix…' : 'Gerar Pix'}
                  </button>
                  <p className="text-xs text-fg-muted">O Pix é gerado agora, no banco da empresa, com o valor exato desta cobrança.</p>
                </div>
              )
            )}
            {erroPix && <div role="alert" className="rounded-xl border border-danger/40 bg-danger-soft p-3 text-sm">{erroPix}</div>}
          </section>
        )}
        <p className="text-center text-xs text-fg-subtle">Página de pagamento segura. Nunca pedimos senha ou dados do cartão.</p>
      </div>
    </main>
  );
}
