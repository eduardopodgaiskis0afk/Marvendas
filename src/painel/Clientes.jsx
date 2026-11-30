import { useEffect, useRef, useState } from 'react';
import { BellOff, CalendarClock, Download, Eye, Layers, MessageSquare, Pencil, Plus, RefreshCw, Trash2, Upload, Users } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData, formatarContato } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, CartaoNumero, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { clienteDaApi } from './adaptadores.js';
import ImportarClientes from './ImportarClientes.jsx';
import EnviarMensagem from './EnviarMensagem.jsx';
import Servicos from './Servicos.jsx';
import FichaCliente from './FichaCliente.jsx';
import RemoverCliente from './RemoverCliente.jsx';
import { corpoDeVinculo, hojeLocal, rotuloQuantidade, statusGeral } from './clientes-servicos.js';
import { rotuloStatusCliente } from './ficha.js';

const validarEmail = (valor) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim());
// Quantos dias antes do vencimento o cliente conta como "vencendo"
const DIAS_ALERTA = 3;
const FILTROS = [{ id: 'todos', rotulo: 'Todos' }, { id: 'hoje', rotulo: 'Vencem hoje' }, { id: 'vencendo', rotulo: 'Vencidos e vencendo' }, { id: 'renovados', rotulo: 'Renovados' }];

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
  const [vencimento, setVencimento] = useState('');
  const [notificacoes, setNotificacoes] = useState(true);
  const [telas, setTelas] = useState('');
  const [notas, setNotas] = useState('');
  const [importando, setImportando] = useState(false);
  const [loteExcluir, setLoteExcluir] = useState(null); // { ids, limpar }
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [vinculo, setVinculo] = useState(null); // { existentes: [{ id, nome, servicos }], escolhido } — o contato digitado já é de um cliente desta empresa
  const [vinculando, setVinculando] = useState(false);
  const travaSalvar = useRef(false); // trava síncrona: o 2º clique de um duplo clique nem é enviado
  const [excluir, setExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);
  const [mensagemPara, setMensagemPara] = useState(null); // cliente que vai receber uma mensagem manual
  const [duplicado, setDuplicado] = useState(null); // { nome, existentes: [{ id, nome }] } depois de cadastrar um contato que já existe
  const [uso, setUso] = useState(null); // { clientes, limite } da assinatura
  const [ficha, setFicha] = useState(null); // cliente cuja ficha individual está aberta (clique no nome)
  const [servicosDe, setServicosDe] = useState(null); // cliente cujos serviços estão abertos (tela cheia)

  useEffect(() => { chamarApi('/api/conta').then(({ ok, dados }) => { if (ok) setUso(dados.uso); }); }, [clientes.length]);

  const vencendo = (c) => c.diasEfetivos !== null && c.diasEfetivos <= DIAS_ALERTA;
  const totalVencendo = clientes.filter(vencendo).length;
  const totalRenovados = clientes.filter((c) => c.renovadoEm).length;
  const linhas = filtro === 'vencendo' ? clientes.filter(vencendo) : filtro === 'hoje' ? clientes.filter((c) => c.diasEfetivos === 0) : filtro === 'renovados' ? clientes.filter((c) => c.renovadoEm) : clientes;

  const abrirNovo = () => { setEditandoId(null); setNome(''); setContato(''); setProdutoId(''); setVencimento(''); setNotificacoes(true); setTelas(''); setNotas(''); setErro(''); setFormAberto(true); };
  const abrirEdicao = (c) => { setEditandoId(c.id); setNome(c.nome); setContato(formatarContato(c.contato)); setProdutoId(c.produtoId); setVencimento(c.dataVencimento ?? ''); setNotificacoes(c.notificacoes); setTelas(c.telas ?? ''); setNotas(c.notas ?? ''); setErro(''); setFormAberto(true); };
  const fecharForm = () => { setFormAberto(false); setErro(''); };

  // limite de telas do plano escolhido (null = sem limite): vem do plano; o servidor é quem decide
  const planoEscolhido = produtos.find((p) => p.id === produtoId);
  const limiteDoPlano = planoEscolhido?.limiteTelas ?? null;

  const salvar = async (evento, { jaConfirmouContato = false } = {}) => {
    evento?.preventDefault?.();
    if (salvando || travaSalvar.current) return;
    if (!nome.trim()) return setErro('Informe o nome do cliente.');
    if (contato.trim().includes('@') && !validarEmail(contato.trim())) return setErro('Informe um e-mail válido ou um número de telefone.');
    if (!produtoId) return setErro('Selecione um plano.');
    const nTelas = telas === '' ? null : Number(telas);
    if (nTelas !== null && (!Number.isInteger(nTelas) || nTelas < 1 || nTelas > 99)) return setErro('O número de telas deve ficar entre 1 e 99.');
    if (nTelas !== null && limiteDoPlano !== null && nTelas > limiteDoPlano) return setErro(`O plano ${planoEscolhido.nome} permite até ${limiteDoPlano} ${limiteDoPlano === 1 ? 'tela' : 'telas'}.`); // o servidor confere de novo

    travaSalvar.current = true;
    setSalvando(true);
    setErro('');
    // Cliente NOVO com contato que já é de um cliente desta empresa: pergunta antes de salvar (nada é gravado ainda)
    if (!editandoId && !jaConfirmouContato && contato.trim()) {
      const v = await chamarApi('/api/clientes/verificar-contato', { metodo: 'POST', corpo: { contato: contato.trim() } });
      if (v.ok && v.dados.existentes.length > 0) {
        travaSalvar.current = false;
        setSalvando(false);
        return setVinculo({ existentes: v.dados.existentes, escolhido: v.dados.existentes[0].id });
      }
    }
    // O servidor normaliza o telefone e calcula o vencimento; aqui só vai o que foi digitado
    const { ok, dados } = await chamarApi(editandoId ? `/api/clientes/${editandoId}` : '/api/clientes', {
      metodo: editandoId ? 'PUT' : 'POST',
      corpo: {
        nome: nome.trim(), contato: contato.trim(), produtoId: Number(produtoId), notificacoes, telas: nTelas, notas: notas.trim() || null,
        ...(vencimento && { vencimento }),
      },
    });
    travaSalvar.current = false;
    setSalvando(false);
    if (!ok) return setErro(dados?.erro || 'Não foi possível salvar o cliente.');
    const salvo = clienteDaApi(dados);
    definirClientes((atual) => (editandoId ? atual.map((c) => (c.id === salvo.id ? salvo : c)) : [salvo, ...atual]));
    avisar(editandoId ? 'Cliente atualizado.' : 'Cliente cadastrado.', 'sucesso');
    if (!editandoId && !jaConfirmouContato && Array.isArray(dados.possiveisDuplicados) && dados.possiveisDuplicados.length > 0) setDuplicado({ nome: salvo.nome, existentes: dados.possiveisDuplicados });
    return fecharForm();
  };

  // Vincula o plano escolhido, como NOVO SERVIÇO, ao cliente que já existe: nenhum cliente novo, serviços anteriores intactos.
  const vincular = async () => {
    if (vinculando) return;
    const alvo = vinculo.existentes.find((e) => e.id === vinculo.escolhido);
    const plano = produtos.find((p) => p.id === produtoId);
    const { corpo, erro: erroCorpo } = corpoDeVinculo(plano, hojeLocal(), vencimento);
    if (erroCorpo) return setVinculo((v) => ({ ...v, erro: erroCorpo }));
    setVinculando(true);
    const { ok, dados } = await chamarApi(`/api/clientes/${alvo.id}/contratacoes`, { metodo: 'POST', corpo });
    setVinculando(false);
    if (!ok) return setVinculo((v) => ({ ...v, erro: dados?.erro || 'Não foi possível vincular o serviço.' }));
    const lista = await chamarApi('/api/clientes');
    if (lista.ok) definirClientes(lista.dados.map(clienteDaApi));
    avisar(`Serviço ${dados.nomeServico} vinculado ao cliente ${alvo.nome}.`, 'sucesso');
    setVinculo(null);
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

  const exportarCsv = async () => {
    try {
      const r = await fetch('/api/clientes/csv', { credentials: 'same-origin' });
      if (!r.ok) throw new Error('falhou');
      const url = URL.createObjectURL(await r.blob());
      Object.assign(document.createElement('a'), { href: url, download: 'clientes.csv' }).click();
      URL.revokeObjectURL(url);
    } catch { avisar('Não foi possível exportar os clientes.', 'erro'); }
  };

  const removerLote = async () => {
    setExcluindo(true);
    const { ok, dados } = await chamarApi('/api/clientes/excluir-lote', { metodo: 'POST', corpo: { ids: loteExcluir.ids.map(Number) } });
    setExcluindo(false);
    if (ok) {
      const fora = new Set(loteExcluir.ids);
      definirClientes((atual) => atual.filter((c) => !fora.has(c.id)));
      loteExcluir.limpar();
      avisar(`${dados.excluidos} cliente${dados.excluidos === 1 ? '' : 's'} removido${dados.excluidos === 1 ? '' : 's'}.`, 'sucesso');
    } else avisar(dados?.erro || 'Não foi possível remover os clientes.', 'erro');
    setLoteExcluir(null);
  };

  const depoisDeImportar = async (n) => {
    setImportando(false);
    const { ok, dados } = await chamarApi('/api/clientes');
    if (ok) definirClientes(dados.map(clienteDaApi));
    avisar(`${n} cliente${n === 1 ? '' : 's'} importado${n === 1 ? '' : 's'}.`, 'sucesso');
  };

  const colunas = [
    { id: 'nome', rotulo: 'Cliente', valor: (c) => c.nome, render: (c) => <button type="button" onClick={() => setFicha(c)} aria-haspopup="dialog" title="Abrir a ficha do cliente" className="rounded text-left font-medium text-fg hover:text-primary-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{c.nome}</button> },
    { id: 'contato', rotulo: 'WhatsApp / contato', valor: (c) => formatarContato(c.contato), render: (c) => formatarContato(c.contato) || <span className="text-fg-subtle">—</span> },
    { id: 'servicos', rotulo: 'Serviços', valor: (c) => c.servicosAtivos, render: (c) => <button type="button" onClick={() => setServicosDe(c)} aria-label={`Ver os serviços de ${c.nome}: ${rotuloQuantidade(c.servicosAtivos)}`} title="Ver e gerenciar os serviços deste cliente" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Selo tom={c.servicosAtivos === 0 ? 'alerta' : 'primario'}>{rotuloQuantidade(c.servicosAtivos)}</Selo></button> },
    { id: 'situacao', rotulo: 'Situação', valor: (c) => statusGeral(c), render: (c) => { const st = rotuloStatusCliente(statusGeral(c)); return <Selo tom={st.tom}>{st.texto}</Selo>; } },
    { id: 'vencimento', rotulo: 'Próximo vencimento', valor: (c) => c.dataVencimentoEfetivo, render: (c) => (c.servicosAtivos === 0 ? <span className="text-fg-subtle">—</span> : <div className="flex flex-wrap items-center gap-2"><span>{c.dataVencimentoEfetivo ? formatarData(c.dataVencimentoEfetivo) : '—'}</span><SeloVencimento dias={c.diasEfetivos} /></div>) },
    { id: 'notificacoes', rotulo: 'Notificações', valor: (c) => (c.notificacoes ? 'Sim' : 'Não'), render: (c) => (c.notificacoes ? <Selo tom="sucesso">Sim</Selo> : <Selo tom="alerta"><BellOff className="mr-1 inline h-3 w-3" aria-hidden="true" />Não</Selo>) },
    { id: 'telas', rotulo: 'Telas', valor: (c) => c.telas ?? 0, render: (c) => c.telas ?? <span className="text-fg-subtle">—</span>, alinhar: 'right', oculta: true },
    { id: 'notas', rotulo: 'Notas', valor: (c) => c.notas, render: (c) => (c.notas ? <span className="block max-w-48 truncate" title={c.notas}>{c.notas}</span> : <span className="text-fg-subtle">—</span>), oculta: true },
    { id: 'renovado', rotulo: 'Renovado em', valor: (c) => c.renovadoEm, render: (c) => (c.renovadoEm ? new Date(c.renovadoEm).toLocaleDateString('pt-BR') : <span className="text-fg-subtle">—</span>), oculta: true },
  ];

  const botaoNovo = podeEscrever && <Botao onClick={abrirNovo}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar cliente</Botao>;
  const acoesPagina = podeEscrever ? (
    <>
      <Botao variante="neutro" onClick={exportarCsv}><Download className="h-4 w-4" aria-hidden="true" />Exportar</Botao>
      <Botao variante="neutro" onClick={() => setImportando(true)}><Upload className="h-4 w-4" aria-hidden="true" />Importar</Botao>
      {botaoNovo}
    </>
  ) : null;

  if (servicosDe) return <Servicos cliente={servicosDe} produtos={produtos} podeEscrever={podeEscrever} aoVoltar={() => setServicosDe(null)} />;

  return (
    <Pagina titulo="Clientes" descricao="Quem recebe as suas cobranças e quando cada um vence." acoes={acoesPagina}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <CartaoNumero rotulo="Total de clientes" valor={clientes.length} Icone={Users} />
        <CartaoNumero rotulo="Vencidos e vencendo" valor={totalVencendo} Icone={CalendarClock} tom="alerta" detalhe={`Vencidos ou nos próximos ${DIAS_ALERTA} dias`} />
        <CartaoNumero rotulo="Renovados" valor={totalRenovados} Icone={RefreshCw} tom="sucesso" />
        {uso && uso.limite !== null && <CartaoNumero rotulo="Limite de clientes" valor={`${uso.clientes} / ${uso.limite}`} Icone={Users} tom={uso.clientes >= uso.limite ? 'perigo' : uso.clientes >= uso.limite * 0.9 ? 'alerta' : 'primario'} detalhe={uso.clientes >= uso.limite ? 'Limite atingido: fale com o suporte' : `${uso.limite - uso.clientes} vaga(s) restante(s)`} />}
      </div>

      <DataTable
        colunas={colunas} linhas={linhas} chave={(c) => c.id} erro={erroCarga} descricao="Lista de clientes" prefsId="clientes"
        selecionavel={podeEscrever}
        lote={(ids, limpar) => <Botao variante="perigo" onClick={() => setLoteExcluir({ ids, limpar })}><Trash2 className="h-4 w-4" aria-hidden="true" />Excluir selecionados</Botao>}
        textoBusca={(c) => `${c.nome} ${formatarContato(c.contato)}`}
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
            <Botao variante="fantasma" aria-label={`Ver detalhes de ${c.nome}`} title="Detalhes e serviços do cliente" onClick={() => setFicha(c)}><Eye className="h-4 w-4" aria-hidden="true" /></Botao>
            {podeEscrever && <Botao variante="fantasma" aria-label={`Enviar mensagem para ${c.nome}`} title="Enviar mensagem" onClick={() => setMensagemPara(c)}><MessageSquare className="h-4 w-4" aria-hidden="true" /></Botao>}
            <Botao variante="fantasma" aria-label={`Serviços de ${c.nome}`} title="Serviços" onClick={() => setServicosDe(c)}><Layers className="h-4 w-4" aria-hidden="true" /></Botao>
            {podeEscrever && <Botao variante="fantasma" aria-label={`Editar ${c.nome}`} title="Editar" onClick={() => abrirEdicao(c)}><Pencil className="h-4 w-4" aria-hidden="true" /></Botao>}
            {podeEscrever && <Botao variante="fantasma" aria-label={`Remover ${c.nome}`} title="Remover" onClick={() => setExcluir(c)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao>}
          </>
        )}
      />

      {formAberto && (
        <Modal titulo={editandoId ? 'Editar cliente' : 'Adicionar cliente'} descricao="Sem vencimento informado, ele é calculado pelo plano escolhido." aoFechar={fecharForm}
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
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="cli-venc" rotulo="Vencimento" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} ajuda="Opcional." />
              <Campo id="cli-telas" rotulo="Nº de telas" type="number" min="1" max={limiteDoPlano ?? 99} value={telas} onChange={(e) => setTelas(e.target.value)} ajuda={limiteDoPlano === null ? 'Opcional.' : `Opcional. O plano ${planoEscolhido.nome} permite até ${limiteDoPlano}.`} />
            </div>
            <label className="flex items-center gap-2 text-sm text-fg">
              <input type="checkbox" checked={notificacoes} onChange={(e) => setNotificacoes(e.target.checked)} className="h-4 w-4 accent-[rgb(var(--primary))]" />
              Enviar notificações automáticas a este cliente
            </label>
            <div>
              <label htmlFor="cli-notas" className="mb-1.5 block text-sm font-medium text-fg">Notas</label>
              <textarea id="cli-notas" value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={500} rows={3} placeholder="Opcional" className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" />
            </div>
            {erro && <Aviso tom="erro">{erro}</Aviso>}
          </form>
        </Modal>
      )}

      {ficha && <FichaCliente cliente={ficha} podeEnviar={podeEscrever} aoFechar={() => setFicha(null)} aoGerenciarServicos={() => { setServicosDe(ficha); setFicha(null); }} />}

      {mensagemPara && <EnviarMensagem cliente={mensagemPara} aoFechar={() => setMensagemPara(null)} aoEnviado={() => setMensagemPara(null)} />}
      {vinculo && (
        <Modal titulo="Este cliente já está cadastrado" aoFechar={() => setVinculo(null)} largura="max-w-md"
          rodape={(
            <>
              <Botao variante="neutro" onClick={() => setVinculo(null)} data-foco-inicial disabled={vinculando}>Cancelar</Botao>
              <Botao variante="neutro" disabled={vinculando} onClick={() => { setVinculo(null); salvar(null, { jaConfirmouContato: true }); }}>Cadastrar como outro cliente</Botao>
              <Botao carregando={vinculando} disabled={vinculando} onClick={vincular}>Vincular serviço ao cliente existente</Botao>
            </>
          )}>
          <div className="space-y-3 text-sm text-fg-muted">
            {vinculo.existentes.length === 1
              ? <p>O cliente <strong className="text-fg">{vinculo.existentes[0].nome}</strong> já possui cadastro com este contato ({rotuloQuantidade(vinculo.existentes[0].servicos)}). Você deseja vincular este novo serviço ao cadastro existente?</p>
              : (
                <fieldset>
                  <legend className="mb-2">Mais de um cadastro tem este contato. Escolha em qual vincular o novo serviço:</legend>
                  {vinculo.existentes.map((e) => (
                    <label key={e.id} className="flex items-center gap-2 py-1 text-fg"><input type="radio" name="vinculo-alvo" checked={vinculo.escolhido === e.id} onChange={() => setVinculo((v) => ({ ...v, escolhido: e.id }))} className="h-4 w-4 accent-[rgb(var(--primary))]" />{e.nome} <span className="text-fg-muted">({rotuloQuantidade(e.servicos)})</span></label>
                  ))}
                </fieldset>
              )}
            <p>Ao vincular, nenhum cliente novo é criado: o serviço do plano <strong className="text-fg">{produtos.find((p) => p.id === produtoId)?.nome}</strong> é adicionado ao cadastro existente, e os serviços, valores, vencimentos e histórico anteriores continuam como estão.</p>
            <p>Se for outra pessoa que usa o mesmo número, escolha <em>Cadastrar como outro cliente</em>. Em <em>Cancelar</em> nada é salvo e você volta ao formulário.</p>
            {vinculo.erro && <Aviso tom="erro">{vinculo.erro}</Aviso>}
          </div>
        </Modal>
      )}
      {duplicado && (
        <Modal titulo="Já existe cliente com este contato" aoFechar={() => setDuplicado(null)} largura="max-w-md"
          rodape={(
            <>
              <Botao variante="neutro" onClick={() => setDuplicado(null)} data-foco-inicial>Manter os dois cadastros</Botao>
              {clientes.some((x) => String(x.id) === String(duplicado.existentes[0].id)) && <Botao onClick={() => { setServicosDe(clientes.find((x) => String(x.id) === String(duplicado.existentes[0].id))); setDuplicado(null); }}>Ver serviços de {duplicado.existentes[0].nome}</Botao>}
            </>
          )}>
          <div className="space-y-3 text-sm text-fg-muted">
            <p><strong className="text-fg">{duplicado.nome}</strong> foi cadastrado, mas o mesmo contato já está em: {duplicado.existentes.map((e) => e.nome).join(', ')}.</p>
            <p>Pode ser outra pessoa com o mesmo número, então nada foi mesclado. Se for a mesma pessoa, adicione o novo serviço ao cadastro que já existe e remova o novo.</p>
          </div>
        </Modal>
      )}
      {importando && <ImportarClientes aoFechar={() => setImportando(false)} aoImportar={depoisDeImportar} />}
      {loteExcluir && <Confirmar titulo="Excluir selecionados" perigo rotuloConfirmar="Excluir" carregando={excluindo} aoCancelar={() => setLoteExcluir(null)} aoConfirmar={removerLote} texto={`Remover ${loteExcluir.ids.length} cliente${loteExcluir.ids.length === 1 ? '' : 's'}? Os dados ficam retidos por 30 dias e depois são anonimizados.`} />}
      {excluir && <RemoverCliente cliente={excluir} carregando={excluindo} aoCancelar={() => setExcluir(null)} aoConfirmar={remover} />}
    </Pagina>
  );
}
