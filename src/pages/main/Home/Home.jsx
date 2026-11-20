import { useEffect, useRef, useState } from 'react';
import {
  Home as IconeInicio,
  Users,
  Package,
  Bell,
  LogOut,
  Menu,
  X,
  Zap,
  Plus,
  Trash2,
  Info,
  Pencil,
  Check,
  Calendar,
  User,
  Phone,
  Mail,
  KeyRound,
} from 'lucide-react';
import { chamarApi } from '../../../api.js';
import AlterarSenha from './AlterarSenha.jsx';
import { reaisParaCentavos } from '../../../lib/dinheiro.js';
import { formatarData, previaVencimento, formatarContato } from '../../../lib/datas.js';

const itensMenu = [
  { id: 'inicio', rotulo: 'Início', Icone: IconeInicio },
  { id: 'clientes', rotulo: 'Clientes', Icone: Users },
  { id: 'produtos', rotulo: 'Produtos', Icone: Package },
  { id: 'lembretes', rotulo: 'Lembretes', Icone: Bell },
];

// Quantos dias antes do vencimento o cliente aparece em "Próximos vencimentos"
const DIAS_ALERTA = 3;

function obterIniciais(nome) {
  return nome
    .split(' ')
    .slice(0, 2)
    .map((parte) => parte[0])
    .join('')
    .toUpperCase();
}

// "eduardo silva" → "Eduardo"
function primeiroNome(nome = '') {
  const p = nome.trim().split(/\s+/)[0] || '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

function validarEmail(valor) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim());
}

function ConteudoMenu({ paginaAtiva, definirPaginaAtiva, aoSair, aoClicarItem, usuario, aoAlterarSenha }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600">
          <Zap className="h-4 w-4 text-white" />
        </span>
        <span className="text-white font-semibold text-lg">Recarga</span>
      </div>

      <nav className="flex-1 space-y-1 px-3">
        {itensMenu.map(({ id, rotulo, Icone }) => {
          const ativo = paginaAtiva === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                definirPaginaAtiva(id);
                if (aoClicarItem) aoClicarItem();
              }}
              className={
                ativo
                  ? 'flex w-full items-center gap-3 rounded-lg bg-violet-600 px-3 py-2.5 text-sm font-medium text-white transition-colors'
                  : 'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-400 hover:bg-slate-800 hover:text-white transition-colors'
              }
            >
              <Icone className="h-4 w-4" />
              {rotulo}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 px-3 py-4">
        <div className="flex items-center gap-3 rounded-lg px-3 py-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-800 text-sm font-medium text-violet-300">
            {obterIniciais(usuario?.nome || '')}
          </span>
          <div className="flex-1 overflow-hidden">
            <p className="truncate text-sm font-medium text-white">{primeiroNome(usuario?.nome)}</p>
            <p className="truncate text-xs text-slate-500">{usuario?.papel === 'operador' ? 'Operador' : 'ADM'}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (aoClicarItem) aoClicarItem();
              aoAlterarSenha();
            }}
            aria-label="Alterar senha"
            title="Alterar senha"
            className="text-slate-500 hover:text-slate-300 transition-colors"
          >
            <KeyRound className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={aoSair}
            aria-label="Sair"
            className="text-slate-500 hover:text-slate-300 transition-colors"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function SecaoEmConstrucao({ rotulo, Icone }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 py-24 text-center">
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-800">
        <Icone className="h-5 w-5 text-violet-400" />
      </span>
      <p className="text-white font-medium">{rotulo} chegando em breve</p>
      <p className="mt-1 text-sm text-slate-500">Esta seção ainda está sendo construída.</p>
    </div>
  );
}

// A API fala em centavos; o restante da tela ainda usa { valor (reais), comValidade }.
function produtoDaApi(p) {
  return {
    id: String(p.id),
    nome: p.nome,
    valor: p.valorCentavos / 100,
    comValidade: p.diasValidade !== null,
    diasValidade: p.diasValidade,
  };
}

function SecaoProdutos({ produtos, definirProdutos, erroCarga, podeEscrever }) {
  const [salvando, setSalvando] = useState(false);
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [nome, setNome] = useState('');
  const [valor, setValor] = useState('');
  const [comValidade, setComValidade] = useState(false);
  const [diasValidade, setDiasValidade] = useState('');
  const [erro, setErro] = useState('');

  const limparFormulario = () => {
    setNome('');
    setValor('');
    setComValidade(false);
    setDiasValidade('');
    setErro('');
  };

  const lidarComAdicionar = async (evento) => {
    evento.preventDefault();
    if (salvando) return;
    if (!nome.trim()) {
      setErro('Informe o nome do produto.');
      return;
    }
    const valorCentavos = reaisParaCentavos(valor);
    if (valorCentavos === null) {
      setErro('Informe um valor válido, como 29,90.');
      return;
    }
    if (comValidade && (!diasValidade || parseInt(diasValidade, 10) <= 0)) {
      setErro('Informe a quantidade de dias de validade.');
      return;
    }

    setSalvando(true);
    setErro('');
    const { ok, dados } = await chamarApi('/api/produtos', {
      metodo: 'POST',
      corpo: {
        nome: nome.trim(),
        valorCentavos,
        diasValidade: comValidade ? parseInt(diasValidade, 10) : null,
      },
    });
    setSalvando(false);

    if (!ok) {
      setErro(dados?.erro || 'Não foi possível salvar o produto.');
      return;
    }
    definirProdutos((atual) => [produtoDaApi(dados), ...atual]);
    limparFormulario();
    setMostrarFormulario(false);
  };

  const removerProduto = async (id) => {
    const { ok, status, dados } = await chamarApi(`/api/produtos/${id}`, { metodo: 'DELETE' });
    if (ok || status === 404) {
      definirProdutos((atual) => atual.filter((produto) => produto.id !== id));
    } else {
      setErro(dados?.erro || 'Não foi possível remover o produto.');
      setMostrarFormulario(true);
    }
  };

  const preverVencimento = (dias) => {
    const data = new Date();
    data.setDate(data.getDate() + dias);
    return data.toLocaleDateString('pt-BR');
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl text-white">Produtos</h1>
          <p className="mt-2 text-slate-400 text-sm">
            Cadastre os planos e pacotes disponíveis para recarga.
          </p>
        </div>
        {podeEscrever && (
          <button
            type="button"
            onClick={() => setMostrarFormulario((atual) => !atual)}
            className="flex shrink-0 items-center gap-2 rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 transition-colors"
          >
            {mostrarFormulario ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {mostrarFormulario ? 'Cancelar' : 'Adicionar produto'}
          </button>
        )}
      </div>

      {podeEscrever && mostrarFormulario && (
        <form
          onSubmit={lidarComAdicionar}
          className="mt-6 space-y-4 rounded-xl border border-slate-800 bg-slate-950 p-5"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="nomeProduto" className="block text-sm text-slate-300 mb-1.5">
                Nome do produto
              </label>
              <input
                id="nomeProduto"
                type="text"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder="Ex: Plano Turbo 10GB"
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-violet-500 transition-colors"
              />
            </div>
            <div>
              <label htmlFor="valorProduto" className="block text-sm text-slate-300 mb-1.5">
                Valor (R$)
              </label>
              <input
                id="valorProduto"
                type="text"
                inputMode="decimal"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                placeholder="Ex: 29,90"
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-violet-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer select-none mb-3">
              <input
                type="checkbox"
                checked={comValidade}
                onChange={(e) => setComValidade(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-violet-600 focus:ring-2 focus:ring-violet-500"
              />
              Com validade <span className="text-slate-500">(opcional)</span>
            </label>

            {comValidade && (
              <div className="pl-6">
                <label htmlFor="diasValidade" className="block text-sm text-slate-300 mb-1.5">
                  Dias de validade
                </label>
                <input
                  id="diasValidade"
                  type="text"
                  inputMode="numeric"
                  value={diasValidade}
                  onChange={(e) => setDiasValidade(e.target.value.replace(/\D/g, ''))}
                  placeholder="Ex: 15"
                  className="w-40 rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-violet-500 transition-colors"
                />
                {diasValidade && parseInt(diasValidade, 10) > 0 && (
                  <p className="mt-2 text-xs text-slate-500">
                    Se atribuído a um cliente hoje, vence em {preverVencimento(parseInt(diasValidade, 10))}.
                  </p>
                )}
              </div>
            )}
          </div>

          {erro && (
            <p className="text-sm text-rose-400" role="alert">
              {erro}
            </p>
          )}

          <button
            type="submit"
            disabled={salvando}
            className="rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 transition-colors disabled:opacity-60"
          >
            {salvando ? 'Salvando...' : 'Salvar produto'}
          </button>
        </form>
      )}

      {erroCarga && (
        <p className="mt-6 text-sm text-rose-400" role="alert">
          {erroCarga}
        </p>
      )}

      {produtos.length === 0 ? (
        <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 py-24 text-center">
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-800">
            <Package className="h-5 w-5 text-violet-400" />
          </span>
          <p className="text-white font-medium">Nenhum produto cadastrado</p>
          <p className="mt-1 text-sm text-slate-500">Adicione um produto para começar.</p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {produtos.map((produto) => (
            <div key={produto.id} className="rounded-xl border border-slate-800 bg-slate-950 p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-medium text-white truncate">{produto.nome}</h3>
                {podeEscrever && (
                  <button
                    type="button"
                    onClick={() => removerProduto(produto.id)}
                    aria-label="Remover produto"
                    className="shrink-0 text-slate-600 hover:text-rose-400 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-2 text-2xl font-semibold text-violet-400">
                R$ {produto.valor.toFixed(2).replace('.', ',')}
              </p>
              <p className="mt-2 text-xs text-slate-500">
                {produto.comValidade ? `Validade: ${produto.diasValidade} dias` : 'Sem validade'}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Cliente como a API entrega ('vencimento' é YYYY-MM-DD) → formato usado pela tela.
function clienteDaApi(c) {
  return {
    id: String(c.id),
    nome: c.nome,
    contato: c.contato ?? '',
    produtoId: c.produtoId === null ? '' : String(c.produtoId),
    dataVencimento: c.vencimento,
    diasRestantes: c.diasRestantes, // calculado pelo servidor (dia de São Paulo)
    renovadoEm: c.renovadoEm,
    criadoEm: c.criadoEm,
  };
}

function SecaoClientes({ clientes, definirClientes, produtos, usuario, erroCarga, podeEscrever }) {
  const [salvando, setSalvando] = useState(false);
  const [renovandoId, setRenovandoId] = useState(null);
  const renovandoRef = useRef(false); // trava síncrona: o 2º clique de um duplo clique nem é enviado
  const [avisoLista, setAvisoLista] = useState('');
  const [mostrarFormulario, setMostrarFormulario] = useState(false);
  const [editandoId, setEditandoId] = useState(null);
  const [nome, setNome] = useState('');
  const [contato, setContato] = useState('');
  const [produtoId, setProdutoId] = useState('');
  const [erro, setErro] = useState('');
  const [aba, setAba] = useState('gerenciamento');
  const [comprovanteId, setComprovanteId] = useState(null);

  const administrador = primeiroNome(usuario?.nome) || '—';

  const abas = [
    { id: 'gerenciamento', rotulo: 'Gerenciamento' },
    { id: 'vencidos', rotulo: 'Vencidos' },
    { id: 'renovados', rotulo: 'Renovados' },
  ];

  useEffect(() => {
    if (!comprovanteId) return undefined;
    const aoTeclar = (evento) => {
      if (evento.key === 'Escape') setComprovanteId(null);
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [comprovanteId]);

  const limparFormulario = () => {
    setNome('');
    setContato('');
    setProdutoId('');
    setErro('');
    setEditandoId(null);
  };

  const alternarFormulario = () => {
    if (mostrarFormulario) {
      limparFormulario();
      setMostrarFormulario(false);
    } else {
      limparFormulario();
      setMostrarFormulario(true);
    }
  };

  const iniciarEdicao = (cliente) => {
    setNome(cliente.nome);
    setContato(formatarContato(cliente.contato));
    setProdutoId(cliente.produtoId);
    setErro('');
    setEditandoId(cliente.id);
    setMostrarFormulario(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const produtoSelecionado = produtos.find((produto) => produto.id === produtoId);

  const clientesComPrazo = clientes.map((cliente) => ({
    ...cliente,
    restantes: cliente.diasRestantes,
  }));

  // Vencidos = já venceram ou vencem em até DIAS_ALERTA dias
  const aVencer = (cliente) => cliente.restantes !== null && cliente.restantes <= DIAS_ALERTA;

  const totalVencidos = clientesComPrazo.filter(aVencer).length;
  const totalRenovados = clientes.filter((cliente) => cliente.renovadoEm).length;

  const clientesFiltrados =
    aba === 'vencidos'
      ? clientesComPrazo.filter(aVencer).sort((a, b) => a.restantes - b.restantes)
      : aba === 'renovados'
      ? clientesComPrazo.filter((cliente) => cliente.renovadoEm)
      : clientesComPrazo;

  const lidarComSalvar = async (evento) => {
    evento.preventDefault();
    if (salvando) return;
    if (!nome.trim()) {
      setErro('Informe o nome do cliente.');
      return;
    }
    if (contato.trim().includes('@') && !validarEmail(contato.trim())) {
      setErro('Informe um e-mail válido ou um número de telefone.');
      return;
    }
    if (!produtoId) {
      setErro('Selecione um produto.');
      return;
    }

    setSalvando(true);
    setErro('');
    // O servidor normaliza o telefone e calcula o vencimento; aqui só enviamos o que o usuário digitou
    const { ok, dados } = await chamarApi(editandoId ? `/api/clientes/${editandoId}` : '/api/clientes', {
      metodo: editandoId ? 'PUT' : 'POST',
      corpo: { nome: nome.trim(), contato: contato.trim(), produtoId: Number(produtoId) },
    });
    setSalvando(false);

    if (!ok) {
      setErro(dados?.erro || 'Não foi possível salvar o cliente.');
      return;
    }

    const salvo = clienteDaApi(dados);
    definirClientes((atual) =>
      editandoId ? atual.map((c) => (c.id === salvo.id ? salvo : c)) : [salvo, ...atual]
    );
    limparFormulario();
    setMostrarFormulario(false);
  };

  const removerCliente = async (id) => {
    const { ok, status, dados } = await chamarApi(`/api/clientes/${id}`, { metodo: 'DELETE' });
    if (ok || status === 404) {
      definirClientes((atual) => atual.filter((cliente) => cliente.id !== id));
    } else {
      setErro(dados?.erro || 'Não foi possível remover o cliente.');
      setMostrarFormulario(true);
    }
  };

  // O servidor decide a nova data. Mandamos o vencimento que o usuário está vendo: se ele já mudou
  // (duplo clique, outra aba), o servidor não renova de novo e devolve o estado atual (409).
  const renovarCliente = async (cliente) => {
    if (renovandoRef.current) return;
    renovandoRef.current = true;
    setRenovandoId(cliente.id);
    setAvisoLista('');
    const { ok, status, dados } = await chamarApi(`/api/clientes/${cliente.id}/renovar`, {
      metodo: 'POST',
      corpo: { vencimentoAtual: cliente.dataVencimento },
    });
    renovandoRef.current = false;
    setRenovandoId(null);

    const atualizado = ok ? dados : status === 409 ? dados?.cliente : null;
    if (atualizado) {
      const novo = clienteDaApi(atualizado);
      definirClientes((atual) => atual.map((c) => (c.id === novo.id ? novo : c)));
    }
    if (!ok) setAvisoLista(dados?.erro || 'Não foi possível renovar o cliente.');
  };

  // Dados do comprovante
  const clienteComprovante = clientes.find((cliente) => cliente.id === comprovanteId);
  const produtoComprovante = clienteComprovante
    ? produtos.find((item) => item.id === clienteComprovante.produtoId)
    : null;
  const dataCadastro = clienteComprovante?.criadoEm ? new Date(clienteComprovante.criadoEm) : null;
  const dataCadastroValida = dataCadastro && !Number.isNaN(dataCadastro.getTime());
  const contatoComprovante = clienteComprovante?.contato || '';
  const emailComprovante = contatoComprovante.includes('@') ? contatoComprovante : '';
  const telefoneComprovante = contatoComprovante && !emailComprovante ? formatarContato(contatoComprovante) : '';

  const classeBotaoIcone =
    'rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-800';

  return (
    <div>
      <div className="flex items-start justify-between gap-4">
        <h1 className="font-serif text-3xl text-white">Clientes</h1>
        {podeEscrever && (
          <button
            type="button"
            onClick={alternarFormulario}
            className="flex shrink-0 items-center gap-2 rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 transition-colors"
          >
            {mostrarFormulario ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {mostrarFormulario ? 'Cancelar' : 'Adicionar cliente'}
          </button>
        )}
      </div>

      {podeEscrever && mostrarFormulario && (
        <form
          onSubmit={lidarComSalvar}
          className="mt-6 space-y-4 rounded-xl border border-slate-800 bg-slate-950 p-5"
        >
          {editandoId && <p className="text-sm font-medium text-white">Editar cliente</p>}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="nomeCliente" className="block text-sm text-slate-300 mb-1.5">
                Nome
              </label>
              <input
                id="nomeCliente"
                type="text"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder="Nome do cliente"
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-violet-500 transition-colors"
              />
            </div>
            <div>
              <label htmlFor="contatoCliente" className="block text-sm text-slate-300 mb-1.5">
                Telefone ou e-mail <span className="text-slate-500">(opcional)</span>
              </label>
              <input
                id="contatoCliente"
                type="text"
                value={contato}
                onChange={(e) => setContato(e.target.value)}
                placeholder="(00) 00000-0000 ou email@exemplo.com"
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-violet-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label htmlFor="produtoCliente" className="block text-sm text-slate-300 mb-1.5">
              Produto
            </label>
            {produtos.length === 0 ? (
              <p className="text-xs text-amber-400/80">
                Cadastre um produto na aba Produtos antes de adicionar um cliente.
              </p>
            ) : (
              <select
                id="produtoCliente"
                value={produtoId}
                onChange={(e) => setProdutoId(e.target.value)}
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-violet-500 transition-colors"
              >
                <option value="">Selecione um produto</option>
                {produtos.map((produto) => (
                  <option key={produto.id} value={produto.id}>
                    {produto.nome} — R$ {produto.valor.toFixed(2).replace('.', ',')}
                  </option>
                ))}
              </select>
            )}
            {produtoSelecionado && (
              <p className="mt-2 text-xs text-slate-500">
                {produtoSelecionado.comValidade
                  ? `Válido por ${produtoSelecionado.diasValidade} dias a partir de hoje — vence em ${previaVencimento(
                      produtoSelecionado.diasValidade
                    )}.`
                  : 'Este produto não possui validade.'}
              </p>
            )}
          </div>

          {erro && (
            <p className="text-sm text-rose-400" role="alert">
              {erro}
            </p>
          )}

          <button
            type="submit"
            disabled={produtos.length === 0 || salvando}
            className="rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
          >
            {salvando ? 'Salvando...' : editandoId ? 'Salvar alterações' : 'Salvar cliente'}
          </button>
        </form>
      )}

      {(erroCarga || avisoLista) && (
        <p className="mt-4 text-sm text-rose-400" role="alert">
          {erroCarga || avisoLista}
        </p>
      )}

      {/* Resumo + abas */}
      <div className="mt-2 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-h-[232px] w-full rounded-2xl border border-dashed border-teal-900/40 p-5 lg:w-[340px]">
          <dl className="grid gap-4">
            <div>
              <dt className="text-xs text-slate-400">Total</dt>
              <dd className="text-2xl font-semibold text-white">{clientes.length}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Vencidos</dt>
              <dd className="text-2xl font-semibold text-white">{totalVencidos}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Renovados</dt>
              <dd className="text-2xl font-semibold text-white">{totalRenovados}</dd>
            </div>
          </dl>
        </div>

        <div className="flex flex-wrap gap-5 lg:pr-4" role="tablist" aria-label="Filtros de clientes">
          {abas.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={aba === item.id}
              onClick={() => setAba(item.id)}
              className={`h-7 min-w-[110px] rounded-lg bg-violet-600 px-3.5 text-[11px] font-semibold text-white transition hover:bg-violet-500 ${
                aba === item.id ? 'ring-2 ring-violet-500/40' : 'opacity-70'
              }`}
            >
              {item.rotulo}
            </button>
          ))}
        </div>
      </div>

      {/* Lista */}
      <div
        role="tabpanel"
        className="mt-5 min-h-[210px] rounded-2xl border border-dashed border-teal-900/40 p-5"
      >
        {clientesFiltrados.length === 0 ? (
          <div className="flex h-full min-h-[170px] flex-col items-center justify-center text-center">
            <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-slate-800">
              <Users className="h-4 w-4 text-violet-400" />
            </span>
            <p className="text-sm font-medium text-white">
              {aba === 'vencidos'
                ? `Nenhum cliente vencido ou vencendo nos próximos ${DIAS_ALERTA} dias`
                : aba === 'renovados'
                ? 'Nenhum cliente renovado'
                : 'Nenhum cliente cadastrado'}
            </p>
            {aba === 'gerenciamento' && (
              <p className="mt-1 text-sm text-slate-500">Adicione um cliente para começar.</p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {clientesFiltrados.map((cliente) => {
              const produto = produtos.find((item) => item.id === cliente.produtoId);
              const restantes = cliente.restantes;
              return (
                <div
                  key={cliente.id}
                  className="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-950 p-4"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-white">{cliente.nome}</p>
                    <p className="truncate text-xs text-slate-500">
                      {formatarContato(cliente.contato) || 'Sem contato informado'} · {produto?.nome || 'Produto removido'}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {aba === 'vencidos' ? (
                      <>
                        <span
                          className={`mr-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs ${
                            restantes < 0
                              ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                              : 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                          }`}
                        >
                          {restantes < 0
                            ? `Venceu há ${Math.abs(restantes)} dia(s)`
                            : restantes === 0
                            ? 'Vence hoje'
                            : `Vence em ${restantes} dia(s)`}
                        </span>
                        <button
                          type="button"
                          onClick={() => renovarCliente(cliente)}
                          disabled={renovandoId !== null}
                          className="rounded-lg bg-violet-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {renovandoId === cliente.id ? 'Renovando...' : 'Renovar'}
                        </button>
                      </>
                    ) : (
                      <>
                        {aba === 'renovados' && cliente.renovadoEm && (
                          <span className="mr-1 whitespace-nowrap text-xs text-slate-500">
                            Renovado em {new Date(cliente.renovadoEm).toLocaleDateString('pt-BR')}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setComprovanteId(cliente.id)}
                          aria-label="Ver comprovante"
                          title="Ver comprovante"
                          className={`${classeBotaoIcone} text-violet-400 hover:text-violet-300`}
                        >
                          <Info className="h-4 w-4" />
                        </button>
                        {podeEscrever && (
                          <button
                            type="button"
                            onClick={() => iniciarEdicao(cliente)}
                            aria-label="Alterar cliente"
                            title="Alterar cliente"
                            className={`${classeBotaoIcone} hover:text-white`}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                      </>
                    )}
                    {podeEscrever && (
                      <button
                        type="button"
                        onClick={() => removerCliente(cliente.id)}
                        aria-label="Remover cliente"
                        title="Remover cliente"
                        className={`${classeBotaoIcone} hover:text-rose-400`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Comprovante no meio da tela */}
      {clienteComprovante && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setComprovanteId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Comprovante de venda"
            onClick={(evento) => evento.stopPropagation()}
            className="relative w-full max-w-sm rounded-2xl border border-violet-500/60 bg-[#0a0a18] p-5 shadow-[0_0_40px_rgba(124,58,237,0.35)]"
          >
            <button
              type="button"
              onClick={() => setComprovanteId(null)}
              aria-label="Fechar comprovante"
              className="absolute right-3 top-3 text-slate-500 transition-colors hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>

            <h2 className="px-6 text-center text-lg font-bold text-white">COMPROVANTE DE VENDA</h2>

            <div className="mt-3 border-t border-dashed border-violet-400/40 pt-3 text-center">
              <p className="text-xs text-slate-300">Status: Venda Realizada com Sucesso</p>
              <p className="mt-1 flex items-center justify-center gap-2 text-lg font-bold text-violet-300">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500">
                  <Check className="h-3 w-3 text-white" strokeWidth={3} />
                </span>
                VENDA CONFIRMADA
              </p>
              <p className="mt-2 text-xs text-slate-300">Data e Hora:</p>
              <p className="mt-1 flex items-center justify-center gap-2 text-base font-semibold text-white">
                <Calendar className="h-4 w-4 text-violet-400" />
                {dataCadastroValida
                  ? `${dataCadastro.toLocaleDateString('pt-BR')} - ${dataCadastro.toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}`
                  : '—'}
              </p>
            </div>

            <div className="mt-3 border-t border-dashed border-violet-400/40 pt-3 text-sm">
              <p className="text-slate-300">
                Produto: <span className="font-medium text-white">{produtoComprovante?.nome || 'Produto removido'}</span>
              </p>
            </div>

            <div className="mt-3 space-y-2 border-t border-dashed border-violet-400/40 pt-3 text-sm">
              <p className="flex items-center gap-2 text-slate-300">
                <User className="h-4 w-4 text-violet-400" />
                Cliente: <span className="font-medium text-white">{clienteComprovante.nome}</span>
              </p>
              <p className="flex items-center gap-2 text-slate-300">
                <Phone className="h-4 w-4 text-violet-400" />
                Telefone: <span className="font-medium text-white">{telefoneComprovante || '—'}</span>
              </p>
              <p className="flex items-center gap-2 text-slate-300">
                <Mail className="h-4 w-4 text-violet-400" />
                E-mail: <span className="font-medium text-white">{emailComprovante || '—'}</span>
              </p>
            </div>

            <div className="mt-3 border-t border-dashed border-violet-400/40 pt-3 text-sm">
              <p className="text-slate-300">
                {usuario?.papel === 'operador' ? 'Operador' : 'ADM'}: <span className="font-medium text-white">{administrador}</span>
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Home({ aoSair = () => {}, usuario }) {
  const [paginaAtiva, setPaginaAtiva] = useState('inicio');
  const [menuAberto, setMenuAberto] = useState(false);
  const [alterandoSenha, setAlterandoSenha] = useState(false);
  const [produtos, setProdutos] = useState([]);
  const [erroProdutos, setErroProdutos] = useState('');
  const [clientes, setClientes] = useState([]);
  const [erroClientes, setErroClientes] = useState('');

  // Clientes vêm do servidor
  useEffect(() => {
    let cancelado = false;
    chamarApi('/api/clientes').then(({ ok, dados }) => {
      if (cancelado) return;
      if (ok) setClientes(dados.map(clienteDaApi));
      else setErroClientes(dados?.erro || 'Não foi possível carregar os clientes.');
    });
    return () => { cancelado = true; };
  }, []);

  // Produtos vêm do servidor (persistem entre recarregamentos)
  useEffect(() => {
    let cancelado = false;
    chamarApi('/api/produtos').then(({ ok, dados }) => {
      if (cancelado) return;
      if (ok) setProdutos(dados.map(produtoDaApi));
      else setErroProdutos(dados?.erro || 'Não foi possível carregar os produtos.');
    });
    return () => { cancelado = true; };
  }, []);

  // Só cosmético: quem decide é o servidor (403). Operador consulta e renova; admin faz tudo.
  const podeEscrever = usuario?.papel !== 'operador';

  const itemAtivo = itensMenu.find((item) => item.id === paginaAtiva);

  const proximosVencimentos = clientes
    .map((cliente) => ({
      ...cliente,
      restantes: cliente.diasRestantes,
    }))
    .filter((cliente) => cliente.restantes !== null && cliente.restantes >= 0 && cliente.restantes <= DIAS_ALERTA)
    .sort((a, b) => a.restantes - b.restantes);

  const clientesAtivos = clientes.filter(
    (cliente) => cliente.diasRestantes === null || cliente.diasRestantes >= 0
  ).length;

  const estatisticas = [
    { rotulo: 'Clientes ativos', valor: clientesAtivos, Icone: Users },
    { rotulo: 'Produtos cadastrados', valor: produtos.length, Icone: Package },
    { rotulo: 'Vencendo em breve', valor: proximosVencimentos.length, Icone: Bell },
  ];

  const rotuloPrazo = (dias) => (dias === 0 ? 'Hoje' : dias === 1 ? 'Amanhã' : `Em ${dias} dias`);

  return (
    <div className="flex min-h-screen w-full bg-slate-900">
      {/* Sidebar - desktop */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:border-r md:border-slate-800 md:bg-slate-950">
        <ConteudoMenu
          paginaAtiva={paginaAtiva}
          definirPaginaAtiva={setPaginaAtiva}
          aoSair={aoSair}
          usuario={usuario}
          aoAlterarSenha={() => setAlterandoSenha(true)}
        />
      </aside>

      {/* Menu - mobile (drawer) */}
      {menuAberto && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="fixed inset-0 bg-black opacity-70"
            onClick={() => setMenuAberto(false)}
          />
          <div className="fixed inset-y-0 left-0 z-50 w-64 bg-slate-950">
            <div className="flex justify-end px-3 py-3">
              <button
                type="button"
                onClick={() => setMenuAberto(false)}
                aria-label="Fechar menu"
                className="text-slate-500 hover:text-slate-300 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <ConteudoMenu
              paginaAtiva={paginaAtiva}
              definirPaginaAtiva={setPaginaAtiva}
              aoSair={aoSair}
              aoClicarItem={() => setMenuAberto(false)}
              usuario={usuario}
              aoAlterarSenha={() => setAlterandoSenha(true)}
            />
          </div>
        </div>
      )}

      <div className="flex flex-1 flex-col">
        {/* Barra superior - mobile */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-3 md:hidden">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-600">
              <Zap className="h-3.5 w-3.5 text-white" />
            </span>
            <span className="text-white font-semibold">Recarga</span>
          </div>
          <button
            type="button"
            onClick={() => setMenuAberto(true)}
            aria-label="Abrir menu"
            className="text-slate-400 hover:text-white transition-colors"
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>

        <main className="flex-1 px-6 py-8 md:px-10 md:py-10">
          {paginaAtiva === 'inicio' ? (
            <>
              <h1 className="font-serif text-3xl text-white">Painel geral</h1>
              <p className="mt-2 text-slate-400 text-sm">
                Um resumo do que está acontecendo com sua base de clientes.
              </p>

              <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
                {estatisticas.map(({ rotulo, valor, Icone }) => (
                  <div
                    key={rotulo}
                    className="rounded-xl border border-slate-800 bg-slate-950 p-5"
                  >
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800">
                      <Icone className="h-4 w-4 text-violet-400" />
                    </span>
                    <p className="mt-4 text-2xl font-semibold text-white">{valor}</p>
                    <p className="mt-1 text-sm text-slate-400">{rotulo}</p>
                  </div>
                ))}
              </div>

              <div className="mt-8 rounded-xl border border-slate-800 bg-slate-950">
                <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
                  <p className="font-medium text-white">Próximos vencimentos</p>
                  <button
                    type="button"
                    onClick={() => setPaginaAtiva('clientes')}
                    className="text-sm text-violet-300 hover:text-violet-200 transition-colors"
                  >
                    Ver clientes
                  </button>
                </div>

                {proximosVencimentos.length === 0 ? (
                  <p className="px-5 py-10 text-center text-sm text-slate-500">
                    Nenhum cliente vence nos próximos {DIAS_ALERTA} dias.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {proximosVencimentos.map((cliente) => {
                      const produto = produtos.find((item) => item.id === cliente.produtoId);
                      return (
                        <div key={cliente.id} className="flex items-center gap-4 px-5 py-4">
                          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-800 text-xs font-medium text-violet-300">
                            {obterIniciais(cliente.nome)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-white">{cliente.nome}</p>
                            <p className="truncate text-sm text-slate-500">
                              {produto?.nome || 'Produto removido'} · vence em{' '}
                              {formatarData(cliente.dataVencimento)}
                            </p>
                          </div>
                          <span
                            className={`whitespace-nowrap text-sm ${
                              cliente.restantes <= 1 ? 'text-amber-400' : 'text-slate-400'
                            }`}
                          >
                            {rotuloPrazo(cliente.restantes)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : paginaAtiva === 'clientes' ? (
            <SecaoClientes
              clientes={clientes}
              definirClientes={setClientes}
              produtos={produtos}
              usuario={usuario}
              erroCarga={erroClientes}
              podeEscrever={podeEscrever}
            />
          ) : paginaAtiva === 'produtos' ? (
            <SecaoProdutos
              produtos={produtos}
              definirProdutos={setProdutos}
              erroCarga={erroProdutos}
              podeEscrever={podeEscrever}
            />
          ) : (
            <SecaoEmConstrucao rotulo={itemAtivo.rotulo} Icone={itemAtivo.Icone} />
          )}
        </main>
      </div>
      {alterandoSenha && <AlterarSenha aoFechar={() => setAlterandoSenha(false)} />}
    </div>
  );
}