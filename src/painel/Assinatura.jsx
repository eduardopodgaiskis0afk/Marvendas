import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Loader2 } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Cartao, Pagina, Selo } from '../ui/blocos.jsx';
import { useAssinatura } from './useAssinatura.js';

// Renovação da própria assinatura (T22). O preço e a duração vêm do servidor pelo plano escolhido; esta tela nunca os envia.
const duracao = (p) => `${p.duracaoQtd} ${p.duracaoUnidade === 'MESES' ? (p.duracaoQtd === 1 ? 'mês' : 'meses') : (p.duracaoQtd === 1 ? 'dia' : 'dias')}`;
const ESTADOS = { PAGO: ['sucesso', 'Pago'], EM_ANALISE: ['alerta', 'Em análise'] };

export function Renovacao({ planos, aoRenovar, planoAtual = null }) {
  const [planoId, setPlanoId] = useState((planos.find((p) => p.nome === planoAtual) ?? planos[0])?.id ?? null); // começa pelo plano que a conta já tem
  const [pedido, setPedido] = useState(null); // { pedido, pix }
  const [estado, setEstado] = useState('AGUARDANDO');
  const [venceEm, setVenceEm] = useState(null);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [copiado, setCopiado] = useState(false);

  const gerar = async () => {
    if (enviando || planoId === null) return;
    setEnviando(true); setErro('');
    const r = await chamarApi('/api/assinatura/renovar', { metodo: 'POST', corpo: { planoId } });
    setEnviando(false);
    if (!r.ok) return setErro(r.dados?.erro || 'Não foi possível gerar o Pix agora.');
    setEstado('AGUARDANDO');
    return setPedido(r.dados);
  };

  useEffect(() => {
    if (!pedido || estado !== 'AGUARDANDO') return undefined;
    const t = setInterval(async () => {
      const r = await chamarApi(`/api/assinatura/pedidos/${pedido.pedido.id}`);
      if (r.ok && r.dados.estado !== 'AGUARDANDO') { setEstado(r.dados.estado); setVenceEm(r.dados.venceEmDepois); if (r.dados.estado === 'PAGO') aoRenovar?.(); }
    }, 3000);
    return () => clearInterval(t);
  }, [pedido, estado, aoRenovar]);

  const copiar = async () => { try { await navigator.clipboard.writeText(pedido.pix.copiaECola); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* o código segue visível */ } };
  const simular = async () => { await chamarApi(`/api/assinatura/pedidos/${pedido.pedido.id}/simular-pagamento`, { metodo: 'POST', corpo: {} }); };

  if (planos.length === 0) return <Aviso tom="info">Nenhum plano está disponível para renovação online no momento. Fale com o suporte.</Aviso>;
  if (estado === 'PAGO') {
    return (
      <div className="flex items-start gap-3" role="status">
        <CheckCircle2 className="mt-0.5 h-6 w-6 text-success" aria-hidden="true" />
        <div><p className="font-medium text-fg">Pagamento confirmado!</p><p className="text-sm text-fg-muted">Sua assinatura vale até {formatarData(venceEm)}.</p></div>
      </div>
    );
  }
  if (estado === 'EM_ANALISE') return <Aviso tom="alerta">Recebemos o seu pagamento e vamos conferir. Você será avisado.</Aviso>;
  if (estado === 'EXPIRADO') return <div className="space-y-3"><Aviso tom="alerta">Este Pix expirou.</Aviso><Botao onClick={() => { setPedido(null); setEstado('AGUARDANDO'); }}>Gerar um novo</Botao></div>;
  if (pedido) {
    return (
      <div className="max-w-md space-y-3">
        <p className="text-sm text-fg-muted">{pedido.pedido.planoNome}: <strong className="text-fg">{formatarReais(pedido.pix.valorCentavos)}</strong></p>
        <textarea readOnly aria-label="Pix copia e cola" rows={4} value={pedido.pix.copiaECola} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-xs text-fg" />
        <Botao variante="neutro" onClick={copiar}><Copy className="h-4 w-4" aria-hidden="true" />{copiado ? 'Copiado!' : 'Copiar código Pix'}</Botao>
        <p className="flex items-center gap-2 text-sm text-fg-muted" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Aguardando o pagamento…</p>
        {import.meta.env.DEV && <button type="button" onClick={simular} className="rounded-lg border border-dashed border-warn px-3 py-1.5 text-xs text-warn">Teste: simular pagamento</button>}
      </div>
    );
  }
  return (
    <div className="max-w-md space-y-3">
      <label htmlFor="rn-plano" className="block text-sm font-medium text-fg">Plano</label>
      <select id="rn-plano" value={planoId ?? ''} onChange={(e) => setPlanoId(Number(e.target.value))} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        {planos.map((p) => <option key={p.id} value={p.id}>{p.nome} — {formatarReais(p.precoCentavos)} por {duracao(p)}</option>)}
      </select>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <Botao onClick={gerar} carregando={enviando}>Gerar Pix para renovar</Botao>
    </div>
  );
}

export default function Assinatura() {
  const { dados, erro, carregar } = useAssinatura();
  return (
    <Pagina titulo="Assinatura" descricao="Seu plano, o vencimento e os pagamentos. Renovando antes do vencimento, você não perde nenhum dia.">
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {!dados && !erro && <p className="text-sm text-fg-muted" role="status">Carregando…</p>}
      {dados && (
        <div className="space-y-6">
          <Cartao titulo="Situação atual">
            {dados.conta?.planoNome ? (
              <dl className="grid gap-4 sm:grid-cols-3">
                <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Plano</dt><dd className="mt-1 text-sm font-medium text-fg">{dados.conta.planoNome}</dd></div>
                <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Valor</dt><dd className="mt-1 text-sm font-medium text-fg">{dados.conta.valorCentavos != null ? formatarReais(dados.conta.valorCentavos) : '—'}</dd></div>
                <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Vence em</dt><dd className="mt-1 text-sm font-medium text-fg">{dados.conta.venceEm ? formatarData(dados.conta.venceEm) : '—'}</dd></div>
              </dl>
            ) : <p className="text-sm text-fg-muted">Nenhum plano registrado ainda.</p>}
          </Cartao>
          <Cartao titulo="Renovar">{dados.online ? <Renovacao planos={dados.planos} aoRenovar={() => { carregar(); window.dispatchEvent(new Event('assinatura-inativa')); }} planoAtual={dados.conta?.planoNome ?? null} /> : <p className="text-sm text-fg-muted">A renovação online ainda não está disponível. Fale com o suporte.</p>}</Cartao>
          <Cartao titulo="Histórico de pagamentos" semPadding>
            {dados.historico.length === 0 ? <p className="p-6 text-sm text-fg-muted">Nenhum pagamento registrado ainda.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Histórico de pagamentos da assinatura</caption>
                  <thead><tr className="text-left text-xs uppercase tracking-wide text-fg-subtle"><th scope="col" className="px-4 py-3">Data</th><th scope="col" className="px-4 py-3">Plano</th><th scope="col" className="px-4 py-3 text-right">Valor</th><th scope="col" className="px-4 py-3">Período</th><th scope="col" className="px-4 py-3">Vale até</th><th scope="col" className="px-4 py-3">Situação</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {dados.historico.map((h, i) => (
                      <tr key={`${h.em}-${i}`}>
                        <td className="px-4 py-3">{formatarData(h.em.slice(0, 10))}</td>
                        <td className="px-4 py-3">{h.planoNome ?? (h.origem === 'MANUAL' ? 'Lançado pelo suporte' : '—')}</td>
                        <td className="px-4 py-3 text-right">{formatarReais(h.valorCentavos)}</td>
                        <td className="px-4 py-3">{h.periodoDias ? `${h.periodoDias} dias` : '—'}</td>
                        <td className="px-4 py-3">{h.venceEmDepois ? formatarData(h.venceEmDepois) : '—'}</td>
                        <td className="px-4 py-3"><Selo tom={ESTADOS[h.estado]?.[0] ?? 'neutro'}>{ESTADOS[h.estado]?.[1] ?? h.estado}</Selo></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Cartao>
        </div>
      )}
    </Pagina>
  );
}
