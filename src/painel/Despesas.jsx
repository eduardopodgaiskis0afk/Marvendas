import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Wallet } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais, reaisParaCentavos } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, CartaoNumero, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import RelatorioFinanceiro from './RelatorioFinanceiro.jsx';

// Despesas lançadas à mão (nome, categoria, valor, data, descrição opcional, vínculo opcional). Alimentam o Lucro real do Dashboard.
// Sem vínculo = despesa geral da empresa; com cliente/serviço = custo associado. Custos do plano NÃO são lançados aqui (já são contados sozinhos).
const CATEGORIAS = { geral: 'Despesas gerais', energia: 'Energia elétrica', agua: 'Água', internet: 'Internet', aluguel: 'Aluguel', manutencao: 'Manutenção', equipamentos: 'Equipamentos', servidor: 'Servidor', marketing: 'Marketing', taxas: 'Taxas', pessoal: 'Pessoal', outros: 'Outros' };
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const CLASSE_SELECT = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50';

export default function Despesas() {
  const avisar = useToast();
  const [aba, setAba] = useState('lancamentos');
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState(false);
  const [descricao, setDescricao] = useState('');
  const [valor, setValor] = useState('');
  const [data, setData] = useState(hojeSP);
  const [categoria, setCategoria] = useState('geral');
  const [detalhes, setDetalhes] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [servicoId, setServicoId] = useState('');
  const [clientes, setClientes] = useState([]);
  const [servicos, setServicos] = useState([]);
  const [filtroCat, setFiltroCat] = useState('');
  const [filtroTipo, setFiltroTipo] = useState('');
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);

  const carregar = useCallback(async () => {
    const r = await chamarApi('/api/despesas');
    if (r.ok) { setLista(r.dados); setErro(''); } else if (r.status !== 401) setErro(r.dados?.erro || 'Não foi possível carregar as despesas.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  const abrir = async () => {
    setDescricao(''); setValor(''); setData(hojeSP()); setCategoria('geral'); setDetalhes(''); setClienteId(''); setServicoId(''); setServicos([]); setErroForm(''); setAberto(true);
    const r = await chamarApi('/api/clientes'); // só para escolher o vínculo; se falhar, ainda dá para lançar despesa geral
    if (r.ok) setClientes(r.dados.map((c) => ({ id: c.id, nome: c.nome })));
  };

  const escolherCliente = async (id) => {
    setClienteId(id); setServicoId(''); setServicos([]);
    if (!id) return;
    const r = await chamarApi(`/api/clientes/${id}/contratacoes`);
    if (r.ok) setServicos(r.dados.map((k) => ({ id: k.id, nome: k.nomeServico })));
  };

  const salvar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    if (!descricao.trim()) return setErroForm('Informe o nome da despesa.');
    const valorCentavos = reaisParaCentavos(valor);
    if (valorCentavos === null || valorCentavos <= 0) return setErroForm('Informe um valor válido, como 49,90.');
    if (!data) return setErroForm('Informe a data.');
    setSalvando(true);
    setErroForm('');
    const corpo = { descricao: descricao.trim(), valorCentavos, data, categoria, detalhes: detalhes.trim() || null, clienteId: clienteId ? Number(clienteId) : null, contratacaoId: servicoId ? Number(servicoId) : null };
    const r = await chamarApi('/api/despesas', { metodo: 'POST', corpo });
    setSalvando(false);
    if (!r.ok) return setErroForm(r.dados?.erro || 'Não foi possível salvar a despesa.');
    avisar('Despesa lançada.', 'sucesso');
    setAberto(false);
    return carregar();
  };

  const remover = async () => {
    setExcluindo(true);
    const r = await chamarApi(`/api/despesas/${excluir.id}`, { metodo: 'DELETE' });
    setExcluindo(false);
    if (r.ok || r.status === 404) { avisar('Despesa removida.', 'sucesso'); await carregar(); } else avisar(r.dados?.erro || 'Não foi possível remover.', 'erro');
    setExcluir(null);
  };

  const mes = hojeSP().slice(0, 7);
  const doMes = (lista ?? []).filter((d) => d.data.startsWith(mes));
  const somar = (l) => l.reduce((t, d) => t + d.valorCentavos, 0);
  const totalMes = somar(doMes);
  const geraisMes = somar(doMes.filter((d) => d.tipo === 'GERAL'));
  const vinculadasMes = somar(doMes.filter((d) => d.tipo === 'VINCULADA'));
  const visiveis = (lista ?? []).filter((d) => (!filtroCat || d.categoria === filtroCat) && (!filtroTipo || d.tipo === filtroTipo));
  const botao = <Botao onClick={abrir}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar despesa</Botao>;

  const colunas = [
    { id: 'data', rotulo: 'Data', valor: (d) => d.data, render: (d) => formatarData(d.data) },
    { id: 'descricao', rotulo: 'Nome', valor: (d) => d.descricao, render: (d) => <span><span className="font-medium">{d.descricao}</span>{d.detalhes && <span className="block text-xs text-fg-subtle">{d.detalhes}</span>}</span> },
    { id: 'categoria', rotulo: 'Categoria', valor: (d) => d.categoria, render: (d) => <Selo>{CATEGORIAS[d.categoria] ?? d.categoria}</Selo> },
    { id: 'vinculo', rotulo: 'Vínculo', valor: (d) => d.clienteNome ?? '', render: (d) => (d.tipo === 'GERAL' ? <Selo>Geral</Selo> : <span className="text-sm">{d.clienteNome}{d.servicoNome ? ` · ${d.servicoNome}` : ''}</span>) },
    { id: 'valor', rotulo: 'Valor', valor: (d) => d.valorCentavos, render: (d) => formatarReais(d.valorCentavos), alinhar: 'right' },
  ];

  const abas = (
    <div role="tablist" aria-label="Seções de despesas" className="flex gap-1 border-b border-line">
      {[['lancamentos', 'Lançamentos'], ['relatorio', 'Relatório']].map(([id, rotulo]) => (
        <button key={id} type="button" role="tab" id={`aba-desp-${id}`} aria-selected={aba === id} aria-controls={id === 'relatorio' ? 'painel-desp-relatorio' : undefined} onClick={() => setAba(id)}
          className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${aba === id ? 'border-primary text-primary-text' : 'border-transparent text-fg-muted hover:text-fg'}`}>{rotulo}</button>
      ))}
    </div>
  );

  if (aba === 'relatorio') {
    return (
      <Pagina titulo="Despesas" descricao="Relatório de receita, custos e lucro." >
        {abas}
        <div role="tabpanel" id="painel-desp-relatorio" aria-labelledby="aba-desp-relatorio"><RelatorioFinanceiro /></div>
      </Pagina>
    );
  }

  return (
    <Pagina titulo="Despesas" descricao="O que você gasta para manter o negócio. Entra no lucro real do Dashboard." acoes={botao}>
      {abas}
      <Aviso tom="info">Os custos configurados nos planos já são contados sozinhos no lucro (no momento do pagamento). Não os lance aqui de novo: use esta tela para despesas gerais e para custos extras ligados a um cliente ou serviço.</Aviso>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <CartaoNumero rotulo="Total do mês atual" valor={formatarReais(totalMes)} Icone={Wallet} tom="perigo" />
        <CartaoNumero rotulo="Despesas gerais (mês)" valor={formatarReais(geraisMes)} Icone={Wallet} />
        <CartaoNumero rotulo="Vinculadas a serviços (mês)" valor={formatarReais(vinculadasMes)} Icone={Wallet} />
        <CartaoNumero rotulo="Lançamentos" valor={lista?.length ?? '—'} Icone={Wallet} detalhe="Os 500 mais recentes" />
      </div>

      <div className="flex flex-wrap gap-3">
        <select aria-label="Filtrar por categoria" value={filtroCat} onChange={(e) => setFiltroCat(e.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg">
          <option value="">Todas as categorias</option>
          {Object.entries(CATEGORIAS).map(([k, rotulo]) => <option key={k} value={k}>{rotulo}</option>)}
        </select>
        <select aria-label="Filtrar por tipo" value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value)} className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg">
          <option value="">Gerais e vinculadas</option>
          <option value="GERAL">Só despesas gerais</option>
          <option value="VINCULADA">Só vinculadas a cliente/serviço</option>
        </select>
      </div>

      <DataTable
        colunas={colunas} linhas={visiveis} chave={(d) => d.id} carregando={lista === null && !erro} erro={erro} descricao="Lista de despesas" prefsId="despesas"
        textoBusca={(d) => `${d.descricao} ${CATEGORIAS[d.categoria] ?? ''} ${d.clienteNome ?? ''} ${d.servicoNome ?? ''}`}
        vazio={{ titulo: 'Nenhuma despesa lançada', texto: 'Lance energia, aluguel, anúncios e taxas para ver o lucro real do mês.', acao: botao }}
        acoes={(d) => <Botao variante="fantasma" aria-label={`Remover a despesa ${d.descricao}`} title="Remover" onClick={() => setExcluir(d)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao>}
      />

      {aberto && (
        <Modal titulo="Adicionar despesa" aoFechar={() => setAberto(false)}
          rodape={<><Botao variante="neutro" onClick={() => setAberto(false)}>Cancelar</Botao><Botao type="submit" form="form-despesa" carregando={salvando}>Salvar despesa</Botao></>}>
          <form id="form-despesa" onSubmit={salvar} className="space-y-4">
            <Campo id="desp-desc" rotulo="Nome" value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={120} placeholder="Ex.: Energia elétrica" data-foco-inicial />
            <div>
              <label htmlFor="desp-cat" className="mb-1.5 block text-sm font-medium text-fg">Categoria</label>
              <select id="desp-cat" value={categoria} onChange={(e) => setCategoria(e.target.value)} className={CLASSE_SELECT}>
                {Object.entries(CATEGORIAS).map(([k, rotulo]) => <option key={k} value={k}>{rotulo}</option>)}
              </select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="desp-valor" rotulo="Valor (R$)" value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" placeholder="500,00" />
              <Campo id="desp-data" rotulo="Data" type="date" value={data} onChange={(e) => setData(e.target.value)} />
            </div>
            <Campo id="desp-detalhes" rotulo="Descrição (opcional)" value={detalhes} onChange={(e) => setDetalhes(e.target.value)} maxLength={300} placeholder="Ex.: Conta de outubro" />
            <fieldset className="rounded-xl border border-line p-3">
              <legend className="px-1 text-sm font-medium text-fg">Vincular a um cliente ou serviço (opcional)</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="desp-cli" className="mb-1.5 block text-sm font-medium text-fg">Cliente</label>
                  <select id="desp-cli" value={clienteId} onChange={(e) => escolherCliente(e.target.value)} className={CLASSE_SELECT}>
                    <option value="">Nenhum (despesa geral)</option>
                    {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="desp-svc" className="mb-1.5 block text-sm font-medium text-fg">Serviço</label>
                  <select id="desp-svc" value={servicoId} onChange={(e) => setServicoId(e.target.value)} disabled={!clienteId} className={CLASSE_SELECT}>
                    <option value="">Qualquer serviço do cliente</option>
                    {servicos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
                  </select>
                </div>
              </div>
            </fieldset>
            {erroForm && <Aviso tom="erro">{erroForm}</Aviso>}
          </form>
        </Modal>
      )}

      {excluir && <Confirmar titulo="Remover despesa" perigo rotuloConfirmar="Remover" carregando={excluindo} aoCancelar={() => setExcluir(null)} aoConfirmar={remover} texto={`Remover “${excluir.descricao}” (${formatarReais(excluir.valorCentavos)})? O lucro do mês é recalculado.`} />}
    </Pagina>
  );
}
