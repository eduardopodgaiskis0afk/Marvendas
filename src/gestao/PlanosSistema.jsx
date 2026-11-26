import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { formatarReais, reaisParaCentavos } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, Pagina, Selo } from '../ui/blocos.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { chamar } from './api.js';

// Planos do SISTEMA: o que você vende aos revendedores. Só ativos marcados para a vitrine aparecem no site público.
const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const VAZIO = { nome: '', descricao: '', preco: '', duracaoQtd: '1', duracaoUnidade: 'MESES', limite: '', funcionalidades: '', ordem: '0', ativo: true, vitrine: true };
const reais = (c) => (c / 100).toFixed(2).replace('.', ',');

export default function PlanosSistema() {
  const avisar = useToast();
  const [planos, setPlanos] = useState(null);
  const [erroCarga, setErroCarga] = useState('');
  const [editando, setEditando] = useState(null); // null | 'novo' | plano
  const [f, setF] = useState(VAZIO);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    const r = await chamar('GET', '/planos');
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return; }
    if (r.ok) { setPlanos(r.dados.planos); setErroCarga(''); } else setErroCarga(r.dados.erro || 'Não foi possível carregar os planos.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);

  const abrir = (p) => {
    setErro('');
    setEditando(p);
    setF(p === 'novo' ? VAZIO : { nome: p.nome, descricao: p.descricao ?? '', preco: reais(p.precoCentavos), duracaoQtd: String(p.duracaoQtd), duracaoUnidade: p.duracaoUnidade, limite: p.limiteClientes ?? '', funcionalidades: p.funcionalidades.join('\n'), ordem: String(p.ordem), ativo: p.ativo, vitrine: p.vitrine });
  };
  const mudar = (campo) => (e) => setF((a) => ({ ...a, [campo]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const salvar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    const preco = reaisParaCentavos(f.preco);
    if (preco === null) return setErro('Informe o preço em reais, como 99,90 (0 para grátis).');
    const corpo = {
      nome: f.nome.trim(), descricao: f.descricao.trim() === '' ? null : f.descricao.trim(), precoCentavos: preco, duracaoQtd: Number(f.duracaoQtd), duracaoUnidade: f.duracaoUnidade,
      limiteClientes: f.limite === '' ? null : Number(f.limite), funcionalidades: f.funcionalidades.split('\n').map((x) => x.trim()).filter(Boolean), ordem: Number(f.ordem), ativo: f.ativo, vitrine: f.vitrine,
    };
    setSalvando(true);
    setErro('');
    const r = editando === 'novo' ? await chamar('POST', '/planos', corpo) : await chamar('PUT', `/planos/${editando.id}`, { ...corpo, versao: editando.versao });
    setSalvando(false);
    if (!r.ok) {
      if (r.status === 409 && r.dados.plano) carregar();
      return setErro(r.dados.erro || 'Não foi possível salvar o plano.');
    }
    avisar(editando === 'novo' ? 'Plano criado.' : 'Plano atualizado.', 'sucesso');
    setEditando(null);
    return carregar();
  };

  const colunas = [
    { id: 'nome', rotulo: 'Plano', valor: (p) => p.nome, render: (p) => <span className="font-medium">{p.nome}</span> },
    { id: 'preco', rotulo: 'Preço', valor: (p) => p.precoCentavos, render: (p) => (p.precoCentavos === 0 ? 'Grátis' : formatarReais(p.precoCentavos)), alinhar: 'right' },
    { id: 'duracao', rotulo: 'Duração', valor: (p) => p.duracaoDias, render: (p) => `${p.duracaoQtd} ${p.duracaoUnidade === 'MESES' ? (p.duracaoQtd === 1 ? 'mês' : 'meses') : (p.duracaoQtd === 1 ? 'dia' : 'dias')}` },
    { id: 'limite', rotulo: 'Limite', valor: (p) => p.limiteClientes ?? Infinity, render: (p) => (p.limiteClientes === null ? 'Sem limite' : `${p.limiteClientes} clientes`) },
    { id: 'ativo', rotulo: 'Situação', valor: (p) => (p.ativo ? 1 : 0), render: (p) => <Selo tom={p.ativo ? 'sucesso' : 'neutro'}>{p.ativo ? 'Ativo' : 'Inativo'}</Selo> },
    { id: 'vitrine', rotulo: 'Na vitrine', valor: (p) => (p.vitrine && p.ativo ? 1 : 0), render: (p) => (p.vitrine && p.ativo ? <Selo tom="primario">Visível</Selo> : <span className="text-fg-subtle">—</span>) },
    { id: 'ordem', rotulo: 'Ordem', valor: (p) => p.ordem, render: (p) => p.ordem, alinhar: 'right', oculta: true },
  ];

  return (
    <Pagina titulo="Planos do sistema" descricao="O que você vende aos revendedores. Só planos ativos e marcados para a vitrine aparecem no site público."
      acoes={<Botao onClick={() => abrir('novo')}><Plus className="h-4 w-4" aria-hidden="true" />Novo plano</Botao>}>
      <DataTable
        colunas={colunas} linhas={planos ?? []} chave={(p) => p.id} carregando={planos === null && !erroCarga} erro={erroCarga} descricao="Planos do sistema" prefsId="planos-sistema"
        vazio={{ titulo: 'Nenhum plano ainda', texto: 'Crie o primeiro plano para aparecer na vitrine.' }}
        acoes={(p) => <Botao variante="neutro" onClick={() => abrir(p)} title="Editar"><Pencil className="h-4 w-4" aria-hidden="true" /><span className="hidden lg:inline">Editar</span></Botao>}
      />
      {editando && (
        <Modal titulo={editando === 'novo' ? 'Novo plano' : `Editar: ${editando.nome}`} descricao="Plano inativo some da vitrine, mas nada é apagado." aoFechar={() => setEditando(null)} largura="max-w-2xl"
          rodape={<><Botao variante="neutro" onClick={() => setEditando(null)}>Cancelar</Botao><Botao type="submit" form="form-plano-sistema" carregando={salvando} disabled={!f.nome.trim() || !f.preco.trim()}>Salvar plano</Botao></>}>
          <form id="form-plano-sistema" onSubmit={salvar} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="ps-nome" rotulo="Nome" value={f.nome} onChange={mudar('nome')} maxLength={60} data-foco-inicial />
              <Campo id="ps-preco" rotulo="Preço (R$)" value={f.preco} onChange={mudar('preco')} inputMode="decimal" placeholder="99,90" />
              <Campo id="ps-qtd" rotulo="Duração" type="number" min="1" max={f.duracaoUnidade === 'MESES' ? 120 : 3650} value={f.duracaoQtd} onChange={mudar('duracaoQtd')} />
              <div>
                <label htmlFor="ps-unidade" className="mb-1.5 block text-sm font-medium text-fg">Unidade</label>
                <select id="ps-unidade" value={f.duracaoUnidade} onChange={mudar('duracaoUnidade')} className={CLASSE}><option value="MESES">Meses</option><option value="DIAS">Dias</option></select>
              </div>
              <Campo id="ps-limite" rotulo="Limite de clientes" type="number" min="0" value={f.limite} onChange={mudar('limite')} ajuda="Em branco = sem limite." />
              <Campo id="ps-ordem" rotulo="Ordem na vitrine" type="number" min="0" max="999" value={f.ordem} onChange={mudar('ordem')} ajuda="Menor aparece primeiro." />
            </div>
            <Campo id="ps-desc" rotulo="Descrição curta" value={f.descricao} onChange={mudar('descricao')} maxLength={200} />
            <div>
              <label htmlFor="ps-func" className="mb-1.5 block text-sm font-medium text-fg">Funcionalidades (uma por linha, até 8)</label>
              <textarea id="ps-func" rows={4} value={f.funcionalidades} onChange={mudar('funcionalidades')} className={CLASSE} />
            </div>
            <div className="flex flex-wrap gap-6">
              <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" checked={f.ativo} onChange={mudar('ativo')} className="h-4 w-4 accent-[rgb(var(--primary))]" />Plano ativo</label>
              <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" checked={f.vitrine} onChange={mudar('vitrine')} className="h-4 w-4 accent-[rgb(var(--primary))]" />Mostrar na vitrine pública</label>
            </div>
            {erro && <Aviso tom="erro">{erro}</Aviso>}
          </form>
        </Modal>
      )}
    </Pagina>
  );
}
