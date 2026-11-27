import { useEffect, useMemo, useState } from 'react';
import { Banknote, Clock, Eye, EyeOff, Percent, Receipt, TrendingUp, Wallet } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarReais } from '../lib/dinheiro.js';
import { margemTexto } from './custos.js';
import { avisoDosFiltros, consultaDoRelatorio, graficoDaSerie, PERIODOS, rotuloDoPeriodo, rotuloDoPonto, semMovimento } from './relatorio.js';
import { Aviso, Botao, Cartao, CartaoNumero, Vazio } from '../ui/blocos.jsx';
import GraficoBarras from '../ui/Graficos.jsx';

// Aba "Relatório" de Despesas: faturamento (recebido) ≠ lucro. Só exibe o que o servidor calculou.
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const SELECT = 'rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const INPUT_DATA = `${SELECT} w-40`;

function Rotulado({ id, rotulo, children }) {
  return <div><label htmlFor={id} className="mb-1 block text-xs font-medium text-fg-muted">{rotulo}</label>{children}</div>;
}

export default function RelatorioFinanceiro() {
  const [periodo, setPeriodo] = useState('mes');
  const [data, setData] = useState(hojeSP);
  const [de, setDe] = useState(() => `${hojeSP().slice(0, 7)}-01`);
  const [ate, setAte] = useState(hojeSP);
  const [produtoId, setProdutoId] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [planos, setPlanos] = useState([]);
  const [clientes, setClientes] = useState([]);
  const [rel, setRel] = useState(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let cancelado = false;
    chamarApi('/api/produtos').then((r) => { if (!cancelado && r.ok) setPlanos(r.dados.map((p) => ({ id: p.id, nome: p.nome }))); });
    chamarApi('/api/clientes').then((r) => { if (!cancelado && r.ok) setClientes(r.dados.map((c) => ({ id: c.id, nome: c.nome }))); });
    return () => { cancelado = true; };
  }, []);

  const pedido = useMemo(() => consultaDoRelatorio({ periodo, data, de, ate, produtoId, clienteId }), [periodo, data, de, ate, produtoId, clienteId]);

  useEffect(() => {
    if (pedido.erro) return undefined; // erro de preenchimento é mostrado abaixo; não chama a API
    let cancelado = false;
    chamarApi(`/api/financeiro/relatorio?${pedido.consulta}`).then((r) => {
      if (cancelado) return;
      if (r.ok) { setRel(r.dados); setErro(''); } else if (r.status !== 401) setErro(r.status === 403 ? 'Seu perfil não tem acesso ao relatório financeiro.' : r.dados?.erro || 'Não foi possível carregar o relatório.');
    });
    return () => { cancelado = true; };
  }, [pedido]);

  const [oculto, setOculto] = useState(() => { try { return localStorage.getItem('ocultar-valores') === '1'; } catch { return false; } });
  const alternarOculto = () => {
    const novo = !oculto;
    setOculto(novo);
    try { localStorage.setItem('ocultar-valores', novo ? '1' : '0'); } catch { /* sem armazenamento */ }
  };
  const dinheiro = (c) => (oculto ? 'R$ ••••' : formatarReais(c));
  const aviso = rel ? avisoDosFiltros(rel.filtros) : null;
  const grafico = rel ? graficoDaSerie(rel.serie) : null;
  const mensagemErro = pedido.erro || erro;

  return (
    <div className="space-y-6">
      <Cartao>
        <div className="flex flex-wrap items-end gap-3">
          <Rotulado id="rel-periodo" rotulo="Período">
            <select id="rel-periodo" value={periodo} onChange={(e) => setPeriodo(e.target.value)} className={SELECT}>
              {Object.entries(PERIODOS).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
            </select>
          </Rotulado>
          {periodo === 'personalizado' ? (
            <>
              <Rotulado id="rel-de" rotulo="De"><input id="rel-de" type="date" value={de} onChange={(e) => setDe(e.target.value)} className={INPUT_DATA} /></Rotulado>
              <Rotulado id="rel-ate" rotulo="Até"><input id="rel-ate" type="date" value={ate} onChange={(e) => setAte(e.target.value)} className={INPUT_DATA} /></Rotulado>
            </>
          ) : (
            <Rotulado id="rel-data" rotulo={periodo === 'dia' ? 'Dia' : 'Data de referência'}><input id="rel-data" type="date" value={data} onChange={(e) => setData(e.target.value)} className={INPUT_DATA} /></Rotulado>
          )}
          <Rotulado id="rel-plano" rotulo="Plano">
            <select id="rel-plano" value={produtoId} onChange={(e) => setProdutoId(e.target.value)} className={SELECT}>
              <option value="">Todos os planos</option>
              {planos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </Rotulado>
          <Rotulado id="rel-cliente" rotulo="Cliente">
            <select id="rel-cliente" value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={SELECT}>
              <option value="">Todos os clientes</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </Rotulado>
        </div>
        {rel && !pedido.erro && <p className="mt-3 text-sm text-fg-muted">Período: <strong className="text-fg">{rotuloDoPeriodo(rel.periodo)}</strong></p>}
      </Cartao>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-fg-muted"><strong className="text-fg">Faturamento</strong> é o valor recebido nas vendas. <strong className="text-fg">Lucro estimado</strong> = faturamento − despesas gerais − custos dos serviços (custo do plano na hora do pagamento + despesas vinculadas). Cada valor é contado uma vez só.</p>
        <Botao variante="fantasma" onClick={alternarOculto} aria-pressed={oculto}>{oculto ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}{oculto ? 'Mostrar valores' : 'Ocultar valores'}</Botao>
      </div>

      {mensagemErro && <Aviso tom="erro">{mensagemErro}</Aviso>}
      {aviso && !pedido.erro && <Aviso tom="info">{aviso}</Aviso>}

      {!rel && !mensagemErro && <p className="text-sm text-fg-muted" role="status">Carregando o relatório…</p>}

      {rel && !pedido.erro && !erro && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <CartaoNumero rotulo="Total recebido (faturamento)" valor={dinheiro(rel.recebidoCentavos)} Icone={Banknote} tom="sucesso" detalhe="Cobranças pagas no período" />
            <CartaoNumero rotulo="Total pendente" valor={dinheiro(rel.pendenteCentavos)} Icone={Clock} tom="alerta" detalhe="Cobranças em aberto que vencem no período" />
            <CartaoNumero rotulo="Despesas gerais" valor={dinheiro(rel.despesasGeraisCentavos)} Icone={Wallet} tom="perigo" detalhe="Lançadas sem cliente/serviço" />
            <CartaoNumero rotulo="Custos dos serviços" valor={dinheiro(rel.custosServicoCentavos)} Icone={Receipt} tom="perigo" detalhe={`Planos ${dinheiro(rel.custosPlanoCentavos)} + vinculadas ${dinheiro(rel.despesasVinculadasCentavos)}`} />
            <CartaoNumero rotulo="Lucro estimado" valor={dinheiro(rel.lucroEstimadoCentavos)} Icone={TrendingUp} tom={rel.lucroEstimadoCentavos < 0 ? 'perigo' : 'primario'} detalhe="Recebido − despesas gerais − custos dos serviços" />
            <CartaoNumero rotulo="Margem" valor={margemTexto(rel.margemPercentual)} Icone={Percent} detalhe={rel.margemPercentual === null ? 'Sem faturamento no período' : 'Lucro ÷ recebido'} />
          </div>

          {semMovimento(rel) && <Vazio titulo="Sem movimento neste período" texto="Nenhum pagamento, cobrança em aberto ou despesa caiu neste período e filtro. Troque o período ou limpe os filtros." />}

          <Cartao titulo="Faturamento por serviço" descricao="Somente cobranças pagas no período." semPadding>
            {rel.porServico.length === 0 ? <p className="p-5 text-sm text-fg-muted">Nenhum pagamento recebido no período.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Faturamento por serviço</caption>
                  <thead className="border-b border-line text-xs text-fg-muted"><tr><th scope="col" className="px-5 py-2 font-medium">Serviço</th><th scope="col" className="px-3 py-2 text-right font-medium">Pagamentos</th><th scope="col" className="px-3 py-2 text-right font-medium">Recebido</th><th scope="col" className="px-5 py-2 text-right font-medium">Custo do plano</th></tr></thead>
                  <tbody>
                    {rel.porServico.map((s) => (
                      <tr key={s.servico} className="border-b border-line last:border-0">
                        <td className="px-5 py-2.5 font-medium text-fg">{s.servico}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{s.pagamentos}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{dinheiro(s.recebidoCentavos)}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums text-fg-muted">{dinheiro(s.custoPlanoCentavos)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Cartao>

          <Cartao titulo={`Faturamento por ${rel.serie.granularidade === 'dia' ? 'dia' : 'mês'}`} descricao="Recebido, despesas e lucro em cada ponto do período." semPadding={!grafico}>
            {grafico && <div className="p-0"><GraficoBarras dados={grafico} formatar={(c) => (oculto ? '•' : formatarReais(c))} titulo="Faturamento por período" mensagemVazia="Nenhum pagamento recebido no período." /></div>}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Série por período</caption>
                <thead className="border-b border-t border-line text-xs text-fg-muted"><tr><th scope="col" className="px-5 py-2 font-medium">{rel.serie.granularidade === 'dia' ? 'Dia' : 'Mês'}</th><th scope="col" className="px-3 py-2 text-right font-medium">Recebido</th><th scope="col" className="px-3 py-2 text-right font-medium">Despesas</th><th scope="col" className="px-3 py-2 text-right font-medium">Custo do plano</th><th scope="col" className="px-5 py-2 text-right font-medium">Lucro</th></tr></thead>
                <tbody>
                  {rel.serie.pontos.map((p) => (
                    <tr key={p.periodo} className="border-b border-line last:border-0">
                      <td className="px-5 py-2 text-fg">{rotuloDoPonto(p.periodo, rel.serie.granularidade)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{dinheiro(p.recebidoCentavos)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{dinheiro(p.despesasCentavos)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{dinheiro(p.custoPlanoCentavos)}</td>
                      <td className={`px-5 py-2 text-right font-medium tabular-nums ${p.lucroCentavos < 0 ? 'text-danger' : 'text-fg'}`}>{dinheiro(p.lucroCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Cartao>
        </>
      )}
    </div>
  );
}
