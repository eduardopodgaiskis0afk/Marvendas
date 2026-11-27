import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Link2, Receipt, Search } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Cartao, CartaoNumero, Pagina, Selo, Vazio } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import { useToast } from '../ui/toast.js';

const FILTROS = [
  { id: '', rotulo: 'Todas' }, { id: 'PENDENTE', rotulo: 'Pendentes' }, { id: 'PAGA', rotulo: 'Pagas' }, { id: 'EXPIRADA', rotulo: 'Expiradas' },
  { id: 'REVISAO_MANUAL', rotulo: 'Em revisão' }, { id: 'CANCELADA', rotulo: 'Canceladas' }, { id: 'SUBSTITUIDA', rotulo: 'Substituídas' },
];
const MOTIVOS = { SUBSTITUIDA: 'Substituída', SUSPENSAO: 'Serviço suspenso', CANCELAMENTO_SERVICO: 'Serviço cancelado' };
const LIMITE = 25;

function SeloEstado({ c }) {
  if (c.estado === 'PENDENTE') return <Selo tom="alerta">Pendente</Selo>;
  if (c.estado === 'PAGA') return <Selo tom="sucesso">Paga</Selo>;
  if (c.estado === 'EXPIRADA') return <Selo>Expirada</Selo>;
  if (c.estado === 'REVISAO_MANUAL') return <Selo tom="perigo">Em revisão</Selo>;
  return <Selo>{MOTIVOS[c.canceladaMotivo] ?? 'Cancelada'}</Selo>;
}

// Cobranças da empresa por serviço e ciclo. Pendentes: copiar o link da página de pagamento e marcar como paga (modo manual, O5). A lista é paginada e filtrada NO SERVIDOR.
export default function Cobrancas() {
  const [filtro, setFiltro] = useState('');
  const [busca, setBusca] = useState('');
  const [termo, setTermo] = useState('');
  const [pagina, setPagina] = useState(1);
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const sequencia = useRef(0);
  const avisar = useToast();
  const [pagar, setPagar] = useState(null); // cobrança aguardando confirmação
  const [ocupado, setOcupado] = useState(false);

  // busca: espera 350 ms sem digitar; volta para a página 1
  useEffect(() => {
    const t = setTimeout(() => { setTermo(busca.trim()); setPagina(1); }, 350);
    return () => clearTimeout(t);
  }, [busca]);

  const carregar = useCallback(async () => {
    const minha = ++sequencia.current;
    const p = new URLSearchParams({ limite: String(LIMITE), pagina: String(pagina) });
    if (filtro) p.set('estado', filtro);
    if (termo) p.set('q', termo);
    const { ok, dados: d } = await chamarApi(`/api/cobrancas?${p}`);
    if (minha !== sequencia.current) return; // resposta antiga nunca sobrescreve a nova
    if (ok) { setDados(d); setErro(''); } else setErro(d?.erro || 'Não foi possível carregar as cobranças.');
  }, [filtro, termo, pagina]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga dos dados da tela
  useEffect(() => { carregar(); }, [carregar]);

  const copiarLink = async (c) => {
    const { ok, dados: d } = await chamarApi(`/api/cobrancas/${c.id}/link`, { metodo: 'POST', corpo: {} });
    if (!ok) { avisar(d?.erro || 'Não foi possível obter o link.', 'erro'); return; }
    try { await navigator.clipboard.writeText(d.link); avisar('Link de pagamento copiado.', 'sucesso'); } catch { window.prompt('Copie o link de pagamento:', d.link); }
  };
  const confirmarPagamento = async () => {
    setOcupado(true);
    const { ok, dados: d } = await chamarApi(`/api/cobrancas/${pagar.id}/pagar`, { metodo: 'POST', corpo: {} });
    setOcupado(false);
    setPagar(null);
    if (ok) { avisar('Pagamento registrado. O serviço foi renovado.', 'sucesso'); await carregar(); } else avisar(d?.erro || 'Não foi possível registrar o pagamento.', 'erro');
  };

  const r = dados?.resumo;
  const totalPaginas = dados ? Math.max(1, Math.ceil(dados.total / LIMITE)) : 1;
  const escolher = (id) => { setFiltro(id); setPagina(1); };

  return (
    <Pagina titulo="Cobranças" descricao="Cada cobrança nasce de um serviço e de um ciclo. Aqui você acompanha o que está pendente, pago e o histórico.">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <CartaoNumero rotulo="Pendentes" valor={r ? r.PENDENTE.quantidade : '—'} Icone={Clock} tom="alerta" detalhe={r ? formatarReais(r.PENDENTE.valorCentavos) : undefined} />
        <CartaoNumero rotulo="Pagas" valor={r ? r.PAGA.quantidade : '—'} Icone={CheckCircle2} tom="sucesso" detalhe={r ? formatarReais(r.PAGA.valorCentavos) : undefined} />
        <CartaoNumero rotulo="Expiradas" valor={r ? r.EXPIRADA.quantidade : '—'} Icone={Receipt} tom="neutro" detalhe={r ? formatarReais(r.EXPIRADA.valorCentavos) : undefined} />
        <CartaoNumero rotulo="Em revisão" valor={r ? r.REVISAO_MANUAL.quantidade : '—'} Icone={AlertTriangle} tom="perigo" detalhe="Valor diferente do cobrado" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Situação" className="flex flex-wrap rounded-lg border border-line bg-surface p-0.5">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filtro === f.id} onClick={() => escolher(f.id)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${filtro === f.id ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:text-fg'}`}>{f.rotulo}</button>
          ))}
        </div>
        <label className="relative block w-full sm:w-72">
          <span className="sr-only">Buscar por cliente ou serviço</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} maxLength={80} placeholder="Buscar cliente ou serviço" className="w-full rounded-lg border border-line-strong bg-surface py-2 pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" />
        </label>
      </div>

      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {!erro && !dados && <p className="text-sm text-fg-muted" role="status">Carregando…</p>}
      {dados && (
        <Cartao semPadding>
          {dados.itens.length === 0 ? (
            <Vazio Icone={Receipt} titulo="Nenhuma cobrança aqui" texto={filtro || termo ? 'Nenhuma cobrança com esse filtro. Tente outro.' : 'As cobranças aparecem quando um serviço chega perto do vencimento.'} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] text-left text-sm">
                <caption className="sr-only">Lista de cobranças</caption>
                <thead className="border-b border-line text-xs uppercase tracking-wide text-fg-subtle">
                  <tr><th scope="col" className="px-5 py-3">Cliente</th><th scope="col" className="px-3 py-3">Serviço</th><th scope="col" className="px-3 py-3">Vencimento</th><th scope="col" className="px-3 py-3">Período</th><th scope="col" className="px-3 py-3 text-right">Valor</th><th scope="col" className="px-3 py-3">Situação</th><th scope="col" className="px-5 py-3 text-right">Ações</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {dados.itens.map((c) => (
                    <tr key={c.id} className={c.estado === 'CANCELADA' ? 'text-fg-muted' : ''}>
                      <td className="px-5 py-3 font-medium text-fg">{c.clienteNome}</td>
                      <td className="px-3 py-3">{c.servico ?? <span className="text-fg-subtle">—</span>}{c.ciclo ? <span className="ml-2 text-xs text-fg-subtle">ciclo {c.ciclo}</span> : null}</td>
                      <td className="px-3 py-3">{formatarData(c.vencimento)}</td>
                      <td className="px-3 py-3 text-fg-muted">{c.periodoInicio ? `${formatarData(c.periodoInicio)}${c.periodoFim ? ` a ${formatarData(c.periodoFim)}` : ''}` : '—'}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{formatarReais(c.valorCentavos)}</td>
                      <td className="px-3 py-3"><div className="flex flex-col items-start gap-1"><SeloEstado c={c} />{c.pagoEm && <span className="text-xs text-fg-subtle">em {new Date(c.pagoEm).toLocaleDateString('pt-BR')}</span>}{c.substituidaPor && <span className="text-xs text-fg-subtle">por nova cobrança nº {c.substituidaPor}</span>}</div></td>
                      <td className="px-5 py-3 text-right">
                        {c.estado === 'PENDENTE' && (
                          <div className="flex justify-end gap-2">
                            <Botao variante="neutro" onClick={() => copiarLink(c)} aria-label={`Copiar o link de pagamento da cobrança de ${c.clienteNome}`}><Link2 className="h-4 w-4" aria-hidden="true" /><span className="hidden xl:inline">Copiar link</span></Botao>
                            <Botao variante="neutro" onClick={() => setPagar(c)} aria-label={`Marcar como paga a cobrança de ${c.clienteNome}`}><CheckCircle2 className="h-4 w-4" aria-hidden="true" /><span className="hidden xl:inline">Marcar como paga</span></Botao>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-fg-muted">
            <span>{dados.total} cobrança{dados.total === 1 ? '' : 's'}</span>
            <span className="flex items-center gap-2">
              <Botao variante="neutro" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>Anterior</Botao>
              <span>{pagina} / {totalPaginas}</span>
              <Botao variante="neutro" disabled={pagina >= totalPaginas} onClick={() => setPagina((p) => p + 1)}>Próxima</Botao>
            </span>
          </div>
        </Cartao>
      )}
      <p className="text-xs text-fg-subtle">"Copiar link" copia a página de pagamento da cobrança (a mesma que vai nas mensagens no modo automático). Para reenviar pelo WhatsApp, use "Enviar mensagem" na ficha do cliente.</p>
      {pagar && (
        <Confirmar
          titulo={`Marcar como paga a cobrança de ${pagar.clienteNome}?`} rotuloConfirmar="Marcar como paga" carregando={ocupado}
          texto={`Use quando o cliente já pagou (ex.: pela sua chave Pix). A cobrança de ${formatarReais(pagar.valorCentavos)} com vencimento em ${formatarData(pagar.vencimento)} fica paga e o serviço é renovado pela regra dele. Não dá para desfazer por aqui.`}
          aoConfirmar={confirmarPagamento} aoCancelar={() => setPagar(null)}
        />
      )}
    </Pagina>
  );
}
