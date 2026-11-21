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

// Despesas lançadas à mão (descrição, valor, data, categoria). Alimentam o Lucro real do Dashboard.
const CATEGORIAS = { servidor: 'Servidor', marketing: 'Marketing', taxas: 'Taxas', pessoal: 'Pessoal', outros: 'Outros' };
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export default function Despesas() {
  const avisar = useToast();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState(false);
  const [descricao, setDescricao] = useState('');
  const [valor, setValor] = useState('');
  const [data, setData] = useState(hojeSP);
  const [categoria, setCategoria] = useState('outros');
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

  const abrir = () => { setDescricao(''); setValor(''); setData(hojeSP()); setCategoria('outros'); setErroForm(''); setAberto(true); };

  const salvar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    if (!descricao.trim()) return setErroForm('Informe a descrição.');
    const valorCentavos = reaisParaCentavos(valor);
    if (valorCentavos === null || valorCentavos <= 0) return setErroForm('Informe um valor válido, como 49,90.');
    if (!data) return setErroForm('Informe a data.');
    setSalvando(true);
    setErroForm('');
    const r = await chamarApi('/api/despesas', { metodo: 'POST', corpo: { descricao: descricao.trim(), valorCentavos, data, categoria } });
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
  const totalMes = (lista ?? []).filter((d) => d.data.startsWith(mes)).reduce((t, d) => t + d.valorCentavos, 0);
  const botao = <Botao onClick={abrir}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar despesa</Botao>;

  const colunas = [
    { id: 'data', rotulo: 'Data', valor: (d) => d.data, render: (d) => formatarData(d.data) },
    { id: 'descricao', rotulo: 'Descrição', valor: (d) => d.descricao, render: (d) => <span className="font-medium">{d.descricao}</span> },
    { id: 'categoria', rotulo: 'Categoria', valor: (d) => d.categoria, render: (d) => <Selo>{CATEGORIAS[d.categoria] ?? d.categoria}</Selo> },
    { id: 'valor', rotulo: 'Valor', valor: (d) => d.valorCentavos, render: (d) => formatarReais(d.valorCentavos), alinhar: 'right' },
  ];

  return (
    <Pagina titulo="Despesas" descricao="O que você gasta para manter o negócio. Entra no lucro real do Dashboard." acoes={botao}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <CartaoNumero rotulo="Total do mês atual" valor={formatarReais(totalMes)} Icone={Wallet} tom="perigo" />
        <CartaoNumero rotulo="Lançamentos" valor={lista?.length ?? '—'} Icone={Wallet} detalhe="Os 500 mais recentes" />
      </div>

      <DataTable
        colunas={colunas} linhas={lista ?? []} chave={(d) => d.id} carregando={lista === null && !erro} erro={erro} descricao="Lista de despesas" prefsId="despesas"
        textoBusca={(d) => `${d.descricao} ${CATEGORIAS[d.categoria] ?? ''}`}
        vazio={{ titulo: 'Nenhuma despesa lançada', texto: 'Lance servidor, anúncios e taxas para ver o lucro real do mês.', acao: botao }}
        acoes={(d) => <Botao variante="fantasma" aria-label={`Remover a despesa ${d.descricao}`} title="Remover" onClick={() => setExcluir(d)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao>}
      />

      {aberto && (
        <Modal titulo="Adicionar despesa" aoFechar={() => setAberto(false)}
          rodape={<><Botao variante="neutro" onClick={() => setAberto(false)}>Cancelar</Botao><Botao type="submit" form="form-despesa" carregando={salvando}>Salvar despesa</Botao></>}>
          <form id="form-despesa" onSubmit={salvar} className="space-y-4">
            <Campo id="desp-desc" rotulo="Descrição" value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={120} placeholder="Ex.: Servidor do mês" data-foco-inicial />
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="desp-valor" rotulo="Valor (R$)" value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" placeholder="49,90" />
              <Campo id="desp-data" rotulo="Data" type="date" value={data} onChange={(e) => setData(e.target.value)} />
            </div>
            <div>
              <label htmlFor="desp-cat" className="mb-1.5 block text-sm font-medium text-fg">Categoria</label>
              <select id="desp-cat" value={categoria} onChange={(e) => setCategoria(e.target.value)} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                {Object.entries(CATEGORIAS).map(([k, rotulo]) => <option key={k} value={k}>{rotulo}</option>)}
              </select>
            </div>
            {erroForm && <Aviso tom="erro">{erroForm}</Aviso>}
          </form>
        </Modal>
      )}

      {excluir && <Confirmar titulo="Remover despesa" perigo rotuloConfirmar="Remover" carregando={excluindo} aoCancelar={() => setExcluir(null)} aoConfirmar={remover} texto={`Remover “${excluir.descricao}” (${formatarReais(excluir.valorCentavos)})? O lucro do mês é recalculado.`} />}
    </Pagina>
  );
}
