import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Save, Trash2, X } from 'lucide-react';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import { useToast } from '../ui/toast.js';
import { chamar } from './api.js';
import { LIMITES, MAX_DESCRICOES, adicionarItem, corpoDoForm, editarItem, formDoPlano, moverItem, removerItem } from './planos-form.js';

// Planos do SISTEMA: o centro de controle da vitrine pública. No máximo 4 planos; cada um tem a SUA área de edição (nome, descrição curta,
// preço, identificação da cobrança, texto do botão, descrições uma a uma e mensagem opcional). Tudo o que a vitrine mostra vem daqui.
const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';

function PainelPlano({ plano, numero, aoSalvo, aoExcluir, aoCancelarNovo }) {
  const avisar = useToast();
  const novo = !plano;
  const [f, setF] = useState(() => formDoPlano(plano));
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [alterado, setAlterado] = useState(novo);
  const trava = useRef(false);
  const ultimoItem = useRef(null);
  const mudar = (campo) => (e) => { const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value; setF((a) => ({ ...a, [campo]: v })); setAlterado(true); };
  const mudarItens = (fn) => { setF((a) => ({ ...a, itens: fn(a.itens) })); setAlterado(true); };

  const salvar = async (e) => {
    e.preventDefault();
    if (trava.current) return;
    const { corpo, erro: e1 } = corpoDoForm(f);
    if (e1) return setErro(e1);
    trava.current = true;
    setSalvando(true);
    setErro('');
    const r = novo ? await chamar('POST', '/planos', corpo) : await chamar('PUT', `/planos/${plano.id}`, { ...corpo, versao: plano.versao });
    trava.current = false;
    setSalvando(false);
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return undefined; }
    if (!r.ok) {
      if (r.status === 409 && r.dados.plano) aoSalvo(r.dados.plano, { conflito: true });
      return setErro(r.dados.erro || 'Não foi possível salvar o plano.');
    }
    setAlterado(false);
    avisar(novo ? `Plano ${r.dados.nome} criado.` : `Plano ${r.dados.nome} salvo.`, 'sucesso');
    return aoSalvo(r.dados, { novo });
  };

  const titulo = f.nome.trim() || (novo ? 'Novo plano' : plano.nome);
  return (
    <section aria-labelledby={`plano-${numero}`} className="rounded-2xl border border-line bg-surface shadow-cartao">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-text">{numero}</span>
          <h2 id={`plano-${numero}`} className="text-base font-semibold text-fg">{titulo}</h2>
          {novo ? <Selo tom="alerta">Não salvo</Selo> : (plano.ativo && plano.vitrine ? <Selo tom="primario">Na vitrine</Selo> : <Selo>Fora da vitrine</Selo>)}
          {!novo && alterado && <Selo tom="alerta">Alterações não salvas</Selo>}
          {!novo && <span className="text-sm text-fg-muted">{plano.precoCentavos === 0 ? 'Grátis' : formatarReais(plano.precoCentavos)}{plano.rotuloCobranca ?? ''}</span>}
        </div>
        {novo
          ? <Botao variante="fantasma" onClick={aoCancelarNovo} aria-label="Descartar plano novo"><X className="h-4 w-4" aria-hidden="true" />Descartar</Botao>
          : <Botao variante="fantasma" onClick={() => aoExcluir(plano)} aria-label={`Excluir o plano ${plano.nome}`}><Trash2 className="h-4 w-4" aria-hidden="true" />Excluir</Botao>}
      </header>

      <form onSubmit={salvar} className="space-y-6 px-5 py-5">
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Cartão na vitrine</legend>
          <Campo id={`p${numero}-nome`} rotulo="Nome do plano" value={f.nome} onChange={mudar('nome')} maxLength={LIMITES.nome} placeholder="Ex.: Plus" />
          <Campo id={`p${numero}-desc`} rotulo="Descrição curta" value={f.descricao} onChange={mudar('descricao')} maxLength={LIMITES.descricao} placeholder="Ex.: Ideal para conversas mais longas" />
          <Campo id={`p${numero}-preco`} rotulo="Preço (R$)" value={f.preco} onChange={mudar('preco')} inputMode="decimal" placeholder="39,99" ajuda="0 = grátis." />
          <Campo id={`p${numero}-rotulo`} rotulo="Identificação da cobrança" value={f.rotuloCobranca} onChange={mudar('rotuloCobranca')} maxLength={LIMITES.rotuloCobranca} placeholder="/mês" ajuda="Aparece junto ao preço." />
          <Campo id={`p${numero}-botao`} rotulo="Texto do botão" value={f.textoBotao} onChange={mudar('textoBotao')} maxLength={LIMITES.textoBotao} placeholder="Ex.: Assine o Plus" />
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Descrições e funcionalidades</legend>
          <p className="mb-3 text-xs text-fg-muted">Uma por campo, na ordem em que aparecem na vitrine (até {MAX_DESCRICOES}).</p>
          {f.itens.length === 0 && <p className="mb-3 text-sm text-fg-muted">Nenhuma descrição ainda.</p>}
          <ol className="space-y-2">
            {f.itens.map((item, i) => (
              <li key={item.id} className="flex items-center gap-2">
                <span className="w-6 shrink-0 text-right text-xs text-fg-subtle">{i + 1}.</span>
                <label htmlFor={`p${numero}-item-${item.id}`} className="sr-only">Descrição {i + 1}</label>
                <input id={`p${numero}-item-${item.id}`} ref={i === f.itens.length - 1 ? ultimoItem : undefined} value={item.texto} maxLength={LIMITES.item} onChange={(e) => mudarItens((l) => editarItem(l, item.id, e.target.value))} placeholder="Ex.: Conversas de texto ilimitadas" className={CLASSE} />
                <Botao variante="fantasma" disabled={i === 0} onClick={() => mudarItens((l) => moverItem(l, item.id, -1))} aria-label={`Subir a descrição ${i + 1}`} title="Subir"><ArrowUp className="h-4 w-4" aria-hidden="true" /></Botao>
                <Botao variante="fantasma" disabled={i === f.itens.length - 1} onClick={() => mudarItens((l) => moverItem(l, item.id, 1))} aria-label={`Descer a descrição ${i + 1}`} title="Descer"><ArrowDown className="h-4 w-4" aria-hidden="true" /></Botao>
                <Botao variante="fantasma" onClick={() => mudarItens((l) => removerItem(l, item.id))} aria-label={`Excluir a descrição ${i + 1}`} title="Excluir descrição"><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao>
              </li>
            ))}
          </ol>
          <Botao variante="neutro" className="mt-3" disabled={f.itens.length >= MAX_DESCRICOES} onClick={() => { mudarItens(adicionarItem); setTimeout(() => ultimoItem.current?.focus(), 0); }}>
            <Plus className="h-4 w-4" aria-hidden="true" />Adicionar descrição
          </Botao>
        </fieldset>

        <div>
          <label htmlFor={`p${numero}-msg`} className="mb-1.5 block text-sm font-medium text-fg">Mensagem adicional (opcional)</label>
          <textarea id={`p${numero}-msg`} rows={2} value={f.mensagemAdicional} onChange={mudar('mensagemAdicional')} maxLength={LIMITES.mensagemAdicional} placeholder="Ex.: Já tem um plano? Consulte a ajuda sobre faturamento." className={CLASSE} />
          <p className="mt-1 text-xs text-fg-subtle">Aparece no fim do cartão. Em branco, nada aparece.</p>
        </div>

        <details className="rounded-xl border border-line px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-fg-muted hover:text-fg">Contrato e exibição</summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Campo id={`p${numero}-qtd`} rotulo="Duração do contrato" type="number" min="1" max={f.duracaoUnidade === 'MESES' ? 120 : 3650} value={f.duracaoQtd} onChange={mudar('duracaoQtd')} ajuda="Quanto tempo a compra libera o sistema." />
            <div>
              <label htmlFor={`p${numero}-unidade`} className="mb-1.5 block text-sm font-medium text-fg">Unidade</label>
              <select id={`p${numero}-unidade`} value={f.duracaoUnidade} onChange={mudar('duracaoUnidade')} className={CLASSE}><option value="MESES">Meses</option><option value="DIAS">Dias</option></select>
            </div>
            <Campo id={`p${numero}-limite`} rotulo="Limite de clientes" type="number" min="0" value={f.limite} onChange={mudar('limite')} ajuda="Em branco = sem limite." />
            <Campo id={`p${numero}-ordem`} rotulo="Ordem na vitrine" type="number" min="0" max="999" value={f.ordem} onChange={mudar('ordem')} ajuda="Menor aparece primeiro." />
            <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" checked={f.ativo} onChange={mudar('ativo')} className="h-4 w-4 accent-[rgb(var(--primary))]" />Plano ativo (pode ser comprado)</label>
            <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" checked={f.vitrine} onChange={mudar('vitrine')} className="h-4 w-4 accent-[rgb(var(--primary))]" />Mostrar na vitrine pública</label>
          </div>
        </details>

        {erro && <Aviso tom="erro">{erro}</Aviso>}
        <div className="flex justify-end">
          <Botao type="submit" carregando={salvando} disabled={salvando || (!novo && !alterado)}><Save className="h-4 w-4" aria-hidden="true" />{novo ? 'Criar plano' : 'Salvar alterações'}</Botao>
        </div>
      </form>
    </section>
  );
}

export default function PlanosSistema() {
  const avisar = useToast();
  const [planos, setPlanos] = useState(null);
  const [maximo, setMaximo] = useState(4);
  const [erroCarga, setErroCarga] = useState('');
  const [rascunho, setRascunho] = useState(false); // um plano novo ainda não salvo
  const [excluir, setExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);
  const [geracao, setGeracao] = useState(0); // remonta os painéis depois de recarregar do servidor

  const carregar = useCallback(async () => {
    const r = await chamar('GET', '/planos');
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return; }
    if (r.ok) { setPlanos(r.dados.planos); setMaximo(r.dados.maximo ?? 4); setErroCarga(''); setGeracao((g) => g + 1); } else setErroCarga(r.dados.erro || 'Não foi possível carregar os planos.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);

  const aoSalvo = (p, { novo, conflito } = {}) => {
    if (novo) setRascunho(false);
    if (conflito) avisar('Este plano foi alterado em outra aba. Os dados foram recarregados.', 'erro');
    if (novo || conflito) carregar(); else setPlanos((l) => l.map((x) => (x.id === p.id ? p : x)));
  };

  const confirmarExclusao = async () => {
    if (excluindo) return;
    setExcluindo(true);
    const r = await chamar('DELETE', `/planos/${excluir.id}`, { versao: excluir.versao });
    setExcluindo(false);
    if (r.ok || r.status === 404) avisar(`Plano ${excluir.nome} excluído.`, 'sucesso');
    else avisar(r.dados.erro || 'Não foi possível excluir o plano.', 'erro');
    setExcluir(null);
    carregar();
  };

  const total = (planos?.length ?? 0) + (rascunho ? 1 : 0);
  const noLimite = total >= maximo;
  return (
    <Pagina
      titulo="Planos do sistema"
      descricao={`O que aparece na vitrine pública vem daqui. Até ${maximo} planos; cada um tem os próprios textos, preço e descrições.`}
      acoes={<Botao onClick={() => setRascunho(true)} disabled={planos === null || noLimite} title={noLimite ? `Limite de ${maximo} planos: exclua um para criar outro.` : undefined}><Plus className="h-4 w-4" aria-hidden="true" />Novo plano</Botao>}
    >
      <p className="text-sm text-fg-muted" role="status">{planos === null ? 'Carregando…' : `${planos.length} de ${maximo} planos cadastrados${noLimite ? ' · limite atingido: exclua um plano para criar outro' : ''}.`}</p>
      {erroCarga && <Aviso tom="erro">{erroCarga}</Aviso>}
      {planos?.length === 0 && !rascunho && <Aviso tom="info">Nenhum plano cadastrado: a vitrine fica sem planos até você criar o primeiro.</Aviso>}
      <div className="grid gap-6 2xl:grid-cols-2">
        {(planos ?? []).map((p, i) => <PainelPlano key={`${p.id}-${geracao}`} plano={p} numero={i + 1} aoSalvo={aoSalvo} aoExcluir={setExcluir} />)}
        {rascunho && <PainelPlano key="novo" plano={null} numero={(planos?.length ?? 0) + 1} aoSalvo={aoSalvo} aoCancelarNovo={() => setRascunho(false)} />}
      </div>
      {excluir && (
        <Confirmar titulo="Excluir plano?" perigo rotuloConfirmar="Excluir plano" carregando={excluindo} aoCancelar={() => setExcluir(null)} aoConfirmar={confirmarExclusao}
          texto={`O plano ${excluir.nome} deixa de aparecer na vitrine e não pode mais ser comprado. Contas que já assinaram continuam como estão. Esta ação não pode ser desfeita.`} />
      )}
    </Pagina>
  );
}
