import { useRef, useState } from 'react';
import { CalendarClock, Eye, Pencil, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData, formatarContato } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, CartaoNumero, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { clienteDaApi } from './adaptadores.js';

const validarEmail = (valor) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim());
// Quantos dias antes do vencimento o cliente conta como "vencendo"
const DIAS_ALERTA = 3;
const FILTROS = [{ id: 'todos', rotulo: 'Todos' }, { id: 'vencendo', rotulo: 'Vencidos e vencendo' }, { id: 'renovados', rotulo: 'Renovados' }];

// Selo do vencimento: cor e texto conforme os dias restantes (calculados pelo servidor, dia de São Paulo).
function SeloVencimento({ dias }) {
  if (dias === null) return <Selo>Sem vencimento</Selo>;
  if (dias < 0) return <Selo tom="perigo">Venceu há {Math.abs(dias)} dia{Math.abs(dias) > 1 ? 's' : ''}</Selo>;
  if (dias === 0) return <Selo tom="alerta">Vence hoje</Selo>;
  if (dias <= DIAS_ALERTA) return <Selo tom="alerta">Em {dias} dia{dias > 1 ? 's' : ''}</Selo>;
  return <Selo tom="sucesso">Em {dias} dias</Selo>;
}

export default function Clientes({ clientes, definirClientes, produtos, erroCarga, podeEscrever }) {
  const avisar = useToast();
  const [filtro, setFiltro] = useState('todos');
  const [formAberto, setFormAberto] = useState(false);
  const [editandoId, setEditandoId] = useState(null);
  const [nome, setNome] = useState('');
  const [contato, setContato] = useState('');
  const [produtoId, setProdutoId] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [renovandoId, setRenovandoId] = useState(null);
  const renovandoRef = useRef(false); // trava síncrona: o 2º clique de um duplo clique nem é enviado
  const [detalhe, setDetalhe] = useState(null);
  const [excluir, setExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);

  const planoDe = (c) => produtos.find((p) => p.id === c.produtoId);
  const vencendo = (c) => c.diasRestantes !== null && c.diasRestantes <= DIAS_ALERTA;
  const totalVencendo = clientes.filter(vencendo).length;
  const totalRenovados = clientes.filter((c) => c.renovadoEm).length;
  const linhas = filtro === 'vencendo' ? clientes.filter(vencendo) : filtro === 'renovados' ? clientes.filter((c) => c.renovadoEm) : clientes;

  const abrirNovo = () => { setEditandoId(null); setNome(''); setContato(''); setProdutoId(''); setErro(''); setFormAberto(true); };
  const abrirEdicao = (c) => { setEditandoId(c.id); setNome(c.nome); setContato(formatarContato(c.contato)); setProdutoId(c.produtoId); setErro(''); setFormAberto(true); };
  const fecharForm = () => { setFormAberto(false); setErro(''); };

  const salvar = async (evento) => {
    evento.preventDefault();
    if (salvando) return;
    if (!nome.trim()) return setErro('Informe o nome do cliente.');
    if (contato.trim().includes('@') && !validarEmail(contato.trim())) return setErro('Informe um e-mail válido ou um número de telefone.');
    if (!produtoId) return setErro('Selecione um plano.');

    setSalvando(true);
    setErro('');
    // O servidor normaliza o telefone e calcula o vencimento; aqui só vai o que foi digitado
    const { ok, dados } = await chamarApi(editandoId ? `/api/clientes/${editandoId}` : '/api/clientes', {
      metodo: editandoId ? 'PUT' : 'POST',
      corpo: { nome: nome.trim(), contato: contato.trim(), produtoId: Number(produtoId) },
    });
    setSalvando(false);
    if (!ok) return setErro(dados?.erro || 'Não foi possível salvar o cliente.');
    const salvo = clienteDaApi(dados);
    definirClientes((atual) => (editandoId ? atual.map((c) => (c.id === salvo.id ? salvo : c)) : [salvo, ...atual]));
    avisar(editandoId ? 'Cliente atualizado.' : 'Cliente cadastrado.', 'sucesso');
    return fecharForm();
  };

  const remover = async () => {
    setExcluindo(true);
    const { ok, status, dados } = await chamarApi(`/api/clientes/${excluir.id}`, { metodo: 'DELETE' });
    setExcluindo(false);
    if (ok || status === 404) {
      definirClientes((atual) => atual.filter((c) => c.id !== excluir.id));
      avisar('Cliente removido.', 'sucesso');
    } else avisar(dados?.erro || 'Não foi possível remover o cliente.', 'erro');
    setExcluir(null);
  };

  // O servidor decide a nova data. Vai o vencimento que o usuário está vendo: se já mudou (duplo clique, outra aba),
  // o servidor não renova de novo e devolve o estado atual (409).
  const renovar = async (cliente) => {
    if (renovandoRef.current) return;
    renovandoRef.current = true;
    setRenovandoId(cliente.id);
    const { ok, status, dados } = await chamarApi(`/api/clientes/${cliente.id}/renovar`, { metodo: 'POST', corpo: { vencimentoAtual: cliente.dataVencimento } });
    renovandoRef.current = false;
    setRenovandoId(null);
    const atualizado = ok ? dados : status === 409 ? dados?.cliente : null;
    if (atualizado) {
      const novo = clienteDaApi(atualizado);
      definirClientes((atual) => atual.map((c) => (c.id === novo.id ? novo : c)));
    }
    if (ok) avisar(`Cliente renovado até ${formatarData(clienteDaApi(dados).dataVencimento)}.`, 'sucesso');
    else avisar(dados?.erro || 'Não foi possível renovar o cliente.', 'erro');
  };

  const colunas = [
    { id: 'nome', rotulo: 'Cliente', valor: (c) => c.nome, render: (c) => <span className="font-medium">{c.nome}</span> },
    { id: 'contato', rotulo: 'WhatsApp / contato', valor: (c) => formatarContato(c.contato), render: (c) => formatarContato(c.contato) || <span className="text-fg-subtle">—</span> },
    { id: 'plano', rotulo: 'Plano', valor: (c) => planoDe(c)?.nome, render: (c) => planoDe(c)?.nome ?? <span className="text-fg-subtle">Plano removido</span> },
    { id: 'valor', rotulo: 'Valor', valor: (c) => planoDe(c)?.valor, render: (c) => (planoDe(c) ? formatarReais(Math.round(planoDe(c).valor * 100)) : '—'), alinhar: 'right' },
    { id: 'vencimento', rotulo: 'Vencimento', valor: (c) => c.dataVencimento, render: (c) => <div className="flex flex-wrap items-center gap-2"><span>{c.dataVencimento ? formatarData(c.dataVencimento) : '—'}</span><SeloVencimento dias={c.diasRestantes} /></div> },
    { id: 'renovado', rotulo: 'Renovado em', valor: (c) => c.renovadoEm, render: (c) => (c.renovadoEm ? new Date(c.renovadoEm).toLocaleDateString('pt-BR') : <span className="text-fg-subtle">—</span>), oculta: true },
  ];

  const botaoNovo = podeEscrever && <Botao onClick={abrirNovo}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar cliente</Botao>;

  return (
    <Pagina titulo="Clientes" descricao="Quem recebe as suas cobranças e quando cada um vence." acoes={botaoNovo}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <CartaoNumero rotulo="Total de clientes" valor={clientes.length} Icone={Users} />
        <CartaoNumero rotulo="Vencidos e vencendo" valor={totalVencendo} Icone={CalendarClock} tom="alerta" detalhe={`Vencidos ou nos próximos ${DIAS_ALERTA} dias`} />
        <CartaoNumero rotulo="Renovados" valor={totalRenovados} Icone={RefreshCw} tom="sucesso" />
      </div>

      <DataTable
        colunas={colunas} linhas={linhas} chave={(c) => c.id} erro={erroCarga} descricao="Lista de clientes" prefsId="clientes"
        textoBusca={(c) => `${c.nome} ${formatarContato(c.contato)} ${planoDe(c)?.nome ?? ''}`}
        barra={(
          <div role="tablist" aria-label="Filtro de clientes" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
            {FILTROS.map((f) => (
              <button key={f.id} type="button" role="tab" aria-selected={filtro === f.id} onClick={() => setFiltro(f.id)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${filtro === f.id ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:text-fg'}`}>
                {f.rotulo}
              </button>
            ))}
          </div>
        )}
        vazio={{
          titulo: filtro === 'todos' ? 'Nenhum cliente cadastrado' : 'Nada por aqui',
          texto: filtro === 'todos' ? (produtos.length === 0 ? 'Crie um plano primeiro e depois cadastre o cliente.' : 'Adicione o primeiro cliente para começar.') : 'Nenhum cliente neste filtro.',
          acao: filtro === 'todos' ? botaoNovo : undefined,
        }}
        acoes={(c) => (
          <>
            <Botao variante="fantasma" aria-label={`Ver detalhes de ${c.nome}`} title="Detalhes" onClick={() => setDetalhe(c)}><Eye className="h-4 w-4" aria-hidden="true" /></Botao>
            <Botao variante="neutro" carregando={renovandoId === c.id} disabled={renovandoId !== null || c.dataVencimento === null} onClick={() => renovar(c)} title="Renovar pelo período do plano"><RefreshCw className="h-4 w-4" aria-hidden="true" /><span className="hidden xl:inline">Renovar</span></Botao>
            {podeEscrever && <Botao variante="fantasma" aria-label={`Editar ${c.nome}`} title="Editar" onClick={() => abrirEdicao(c)}><Pencil className="h-4 w-4" aria-hidden="true" /></Botao>}
            {podeEscrever && <Botao variante="fantasma" aria-label={`Remover ${c.nome}`} title="Remover" onClick={() => setExcluir(c)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao>}
          </>
        )}
      />

      {formAberto && (
        <Modal titulo={editandoId ? 'Editar cliente' : 'Adicionar cliente'} descricao="O vencimento é calculado pelo plano escolhido." aoFechar={fecharForm}
          rodape={<><Botao variante="neutro" onClick={fecharForm}>Cancelar</Botao><Botao type="submit" form="form-cliente" carregando={salvando} disabled={produtos.length === 0}>{editandoId ? 'Salvar alterações' : 'Salvar cliente'}</Botao></>}>
          <form id="form-cliente" onSubmit={salvar} className="space-y-4">
            <Campo id="cli-nome" rotulo="Nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome do cliente" data-foco-inicial />
            <Campo id="cli-contato" rotulo="WhatsApp ou e-mail" value={contato} onChange={(e) => setContato(e.target.value)} placeholder="(11) 91234-5678" ajuda="Opcional. O telefone é guardado cifrado." />
            <div>
              <label htmlFor="cli-plano" className="mb-1.5 block text-sm font-medium text-fg">Plano</label>
              <select id="cli-plano" value={produtoId} onChange={(e) => setProdutoId(e.target.value)} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <option value="">Escolha um plano…</option>
                {produtos.map((p) => <option key={p.id} value={p.id}>{p.nome} · {formatarReais(Math.round(p.valor * 100))}</option>)}
              </select>
              {produtos.length === 0 && <p className="mt-1 text-xs text-warn">Cadastre um plano antes de adicionar clientes.</p>}
            </div>
            {erro && <Aviso tom="erro">{erro}</Aviso>}
          </form>
        </Modal>
      )}

      {detalhe && (
        <Modal titulo="Detalhes do cliente" aoFechar={() => setDetalhe(null)} rodape={<Botao variante="neutro" onClick={() => setDetalhe(null)}>Fechar</Botao>}>
          <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
            {[
              ['Cliente', detalhe.nome], ['Contato', formatarContato(detalhe.contato) || '—'], ['Plano', planoDe(detalhe)?.nome ?? 'Plano removido'],
              ['Valor', planoDe(detalhe) ? formatarReais(Math.round(planoDe(detalhe).valor * 100)) : '—'],
              ['Vencimento', detalhe.dataVencimento ? formatarData(detalhe.dataVencimento) : 'Sem vencimento'],
              ['Última renovação', detalhe.renovadoEm ? new Date(detalhe.renovadoEm).toLocaleDateString('pt-BR') : 'Nunca renovado'],
              ['Cadastrado em', detalhe.criadoEm && !Number.isNaN(new Date(detalhe.criadoEm).getTime()) ? new Date(detalhe.criadoEm).toLocaleDateString('pt-BR') : '—'],
            ].map(([rotulo, valor]) => <div key={rotulo}><dt className="text-fg-subtle">{rotulo}</dt><dd className="mt-0.5 font-medium text-fg">{valor}</dd></div>)}
          </dl>
        </Modal>
      )}

      {excluir && <Confirmar titulo="Remover cliente" perigo rotuloConfirmar="Remover" carregando={excluindo} aoCancelar={() => setExcluir(null)} aoConfirmar={remover} texto={`Remover ${excluir.nome}? Os dados ficam retidos por 30 dias e depois são anonimizados, conforme a política de privacidade.`} />}
    </Pagina>
  );
}
