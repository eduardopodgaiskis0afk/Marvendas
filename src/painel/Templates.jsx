import { useCallback, useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Trash2, Wand2 } from 'lucide-react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Cartao, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';

const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const resumo = (t) => (t.length > 90 ? `${t.slice(0, 90)}…` : t);

// Modelos de mensagem da régua. O servidor valida (variáveis permitidas, {empresa} obrigatória, tamanho no pior caso);
// a tela só ajuda: chips para inserir variáveis, prévia ao vivo com dados fictícios e contador do pior caso.
function Editor({ base, aoFechar, aoSalvo, produtos, info }) {
  const editando = Boolean(base.id);
  const [f, setF] = useState({ finalidade: base.finalidade, produtoId: base.produtoId ?? '', conteudo: base.conteudo, comImagem: base.comImagem, ativo: base.ativo, formatoData: info.formatoDataPadrao ?? 'DD/MM/AAAA' });
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const area = useRef(null);
  const fechar = useCallback(() => aoFechar(), [aoFechar]);

  useEffect(() => {
    const t = setTimeout(async () => {
      const { ok, dados } = await chamarApi('/api/templates/previa', { metodo: 'POST', corpo: { conteudo: f.conteudo, comImagem: f.comImagem, formatoData: f.formatoData } });
      setPrevia(ok ? { ok: true, ...dados } : { ok: false, texto: dados?.erro || 'Não foi possível gerar a prévia.' });
    }, 300);
    return () => clearTimeout(t);
  }, [f.conteudo, f.comImagem, f.formatoData]);

  const inserir = (variavel) => {
    const el = area.current;
    const ini = el?.selectionStart ?? f.conteudo.length;
    const fim = el?.selectionEnd ?? f.conteudo.length;
    const novo = `${f.conteudo.slice(0, ini)}{${variavel}}${f.conteudo.slice(fim)}`;
    setF((a) => ({ ...a, conteudo: novo }));
    requestAnimationFrame(() => { el?.focus(); const p = ini + variavel.length + 2; el?.setSelectionRange(p, p); });
  };

  const salvar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    setSalvando(true);
    setErro('');
    const corpo = editando
      ? { conteudo: f.conteudo, comImagem: f.comImagem, ativo: f.ativo, versao: base.versao }
      : { finalidade: f.finalidade, produtoId: f.produtoId === '' ? null : Number(f.produtoId), conteudo: f.conteudo, comImagem: f.comImagem, ativo: f.ativo };
    const { ok, status, dados } = await chamarApi(editando ? `/api/templates/${base.id}` : '/api/templates', { metodo: editando ? 'PUT' : 'POST', corpo });
    setSalvando(false);
    if (ok) return aoSalvo(dados);
    if (status === 409 && dados?.template) aoSalvo(dados.template, true);
    return setErro(dados?.erro || 'Não foi possível salvar o modelo.');
  };

  const limite = f.comImagem ? info.limites.comImagem : info.limites.semImagem;
  return (
    <Modal
      titulo={editando ? 'Editar modelo' : 'Novo modelo'} descricao="O texto é montado no envio com os dados de cada cobrança." aoFechar={fechar} largura="max-w-2xl"
      rodape={<><Botao variante="neutro" onClick={fechar}>Cancelar</Botao><Botao type="submit" form="form-modelo" carregando={salvando}>Salvar modelo</Botao></>}
    >
      <form id="form-modelo" onSubmit={salvar} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="tp-fin" className="mb-1.5 block text-sm font-medium text-fg">Quando usar</label>
            <select id="tp-fin" value={f.finalidade} disabled={editando} onChange={(e) => setF((a) => ({ ...a, finalidade: e.target.value }))} className={CLASSE}>
              {info.padroes.map((p) => <option key={p.finalidade} value={p.finalidade}>{p.rotulo}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="tp-plano" className="mb-1.5 block text-sm font-medium text-fg">Plano</label>
            <select id="tp-plano" value={f.produtoId} disabled={editando} onChange={(e) => setF((a) => ({ ...a, produtoId: e.target.value }))} className={CLASSE}>
              <option value="">Todos os planos</option>
              {produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </div>
        </div>
        {editando && <p className="-mt-2 text-xs text-fg-subtle">Para mudar quando ou para qual plano vale, crie outro modelo.</p>}

        <div>
          <label htmlFor="tp-texto" className="mb-1.5 block text-sm font-medium text-fg">Texto da mensagem</label>
          <textarea id="tp-texto" ref={area} rows={6} value={f.conteudo} onChange={(e) => setF((a) => ({ ...a, conteudo: e.target.value }))} className={CLASSE} data-foco-inicial />
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Inserir variável">
            {info.variaveis.map((v) => (
              <button key={v} type="button" onClick={() => inserir(v)} className="rounded-full border border-line-strong bg-surface px-2.5 py-0.5 text-xs font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{`{${v}}`}</button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-fg-subtle">Use <code>{'{empresa}'}</code>: quem recebe precisa saber quem está cobrando. Sem HTML nem fórmulas.</p>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" checked={f.comImagem} onChange={(e) => setF((a) => ({ ...a, comImagem: e.target.checked }))} className="h-4 w-4 accent-[rgb(var(--primary))]" />Enviar com a imagem do plano (texto vira legenda, até {info.limites.comImagem})</label>
          <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" checked={f.ativo} onChange={(e) => setF((a) => ({ ...a, ativo: e.target.checked }))} className="h-4 w-4 accent-[rgb(var(--primary))]" />Modelo ativo</label>
        </div>

        <div className="rounded-xl border border-line bg-surface-2 p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-fg">Prévia (dados fictícios)</span>
            <span className="flex items-center gap-2 text-xs text-fg-muted">
              <label htmlFor="tp-data">Data</label>
              <select id="tp-data" value={f.formatoData} onChange={(e) => setF((a) => ({ ...a, formatoData: e.target.value }))} className="rounded-md border border-line-strong bg-surface px-1.5 py-0.5 text-xs text-fg">
                {info.formatosData.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </span>
          </div>
          {previa?.ok ? (
            <>
              <p className="whitespace-pre-wrap break-words text-sm text-fg">{previa.texto}</p>
              <p className="mt-2 text-xs text-fg-subtle">Pior caso: {previa.piorCaso} de {limite} caracteres.</p>
            </>
          ) : <p className="text-sm text-danger" role="status">{previa ? previa.texto : 'Gerando prévia…'}</p>}
        </div>
        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </form>
    </Modal>
  );
}

export default function Templates({ produtos }) {
  const avisar = useToast();
  const [info, setInfo] = useState(null);
  const [erroCarga, setErroCarga] = useState('');
  const [editor, setEditor] = useState(null);
  const [excluir, setExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);

  const carregar = useCallback(async () => {
    const { ok, dados } = await chamarApi('/api/templates');
    if (ok) { setInfo(dados); setErroCarga(''); } else setErroCarga(dados?.erro || 'Não foi possível carregar os modelos.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial dos dados da tela
  useEffect(() => { carregar(); }, [carregar]);
  const fecharEditor = useCallback(() => setEditor(null), []);

  if (erroCarga) return <Pagina titulo="Templates"><Aviso tom="erro">{erroCarga}</Aviso></Pagina>;
  if (!info) return <Pagina titulo="Templates"><p className="text-sm text-fg-muted" role="status">Carregando…</p></Pagina>;

  const planoDe = (id) => produtos.find((p) => String(p.id) === String(id))?.nome;
  const doConta = (finalidade) => info.templates.find((t) => t.finalidade === finalidade && t.produtoId === null);
  const novo = (padrao) => setEditor({ finalidade: padrao?.finalidade ?? info.padroes[0].finalidade, produtoId: null, conteudo: padrao?.conteudo ?? '', comImagem: false, ativo: true });

  const colunas = [
    { id: 'finalidade', rotulo: 'Quando', valor: (t) => t.rotuloFinalidade, render: (t) => <span className="font-medium">{t.rotuloFinalidade}</span> },
    { id: 'plano', rotulo: 'Plano', valor: (t) => planoDe(t.produtoId) ?? '', render: (t) => (t.produtoId === null ? <span className="text-fg-muted">Todos os planos</span> : (planoDe(t.produtoId) ?? <span className="text-fg-subtle">Plano removido</span>)) },
    { id: 'texto', rotulo: 'Texto', valor: (t) => t.conteudo, render: (t) => <span className="block max-w-md truncate" title={t.conteudo}>{resumo(t.conteudo)}</span> },
    { id: 'imagem', rotulo: 'Imagem', valor: (t) => (t.comImagem ? 'Sim' : 'Não'), render: (t) => (t.comImagem ? <Selo tom="primario">Com imagem</Selo> : <span className="text-fg-subtle">Só texto</span>) },
    { id: 'ativo', rotulo: 'Situação', valor: (t) => (t.ativo ? 'Ativo' : 'Inativo'), render: (t) => <Selo tom={t.ativo ? 'sucesso' : 'neutro'}>{t.ativo ? 'Ativo' : 'Inativo'}</Selo> },
  ];

  const remover = async () => {
    setExcluindo(true);
    const { ok, status, dados } = await chamarApi(`/api/templates/${excluir.id}`, { metodo: 'DELETE' });
    setExcluindo(false);
    if (ok || status === 404) { avisar('Modelo removido. Volta a valer o padrão do sistema.', 'sucesso'); carregar(); } else avisar(dados?.erro || 'Não foi possível remover o modelo.', 'erro');
    setExcluir(null);
  };

  return (
    <Pagina
      titulo="Templates"
      descricao="As mensagens da régua. Vale o modelo do plano, depois o geral da empresa, depois o padrão do sistema."
      acoes={<Botao onClick={() => novo()}><Plus className="h-4 w-4" aria-hidden="true" />Novo modelo</Botao>}
    >
      <DataTable
        colunas={colunas} linhas={info.templates} chave={(t) => t.id} descricao="Modelos da empresa" prefsId="templates"
        textoBusca={(t) => `${t.rotuloFinalidade} ${planoDe(t.produtoId) ?? ''} ${t.conteudo}`}
        vazio={{ titulo: 'Nenhum modelo próprio', texto: 'Enquanto isso valem os padrões do sistema (abaixo). Personalize qualquer um deles.', Icone: Wand2 }}
        acoes={(t) => (
          <>
            <Botao variante="fantasma" aria-label={`Editar modelo ${t.rotuloFinalidade}`} title="Editar" onClick={() => setEditor(t)}><Pencil className="h-4 w-4" aria-hidden="true" /></Botao>
            <Botao variante="fantasma" aria-label={`Remover modelo ${t.rotuloFinalidade}`} title="Remover" onClick={() => setExcluir(t)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao>
          </>
        )}
      />

      <Cartao titulo="Padrões do sistema" descricao="Usados quando a empresa não tem modelo próprio para aquele momento." semPadding>
        <ul className="divide-y divide-line">
          {info.padroes.map((p) => (
            <li key={p.finalidade} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-fg">{p.rotulo}{doConta(p.finalidade) && <span className="ml-2"><Selo tom="primario">Personalizado</Selo></span>}</p>
                <p className="mt-0.5 text-sm text-fg-muted">{p.conteudo}</p>
              </div>
              {!doConta(p.finalidade) && <Botao variante="neutro" onClick={() => novo(p)}>Personalizar</Botao>}
            </li>
          ))}
        </ul>
      </Cartao>

      {editor && <Editor base={editor} info={info} produtos={produtos} aoFechar={fecharEditor} aoSalvo={(t, conflito) => { setEditor(null); carregar(); if (!conflito) avisar('Modelo salvo.', 'sucesso'); else avisar('O modelo foi alterado por outra pessoa. Tela atualizada.', 'erro'); void t; }} />}
      {excluir && <Confirmar titulo="Remover modelo" perigo rotuloConfirmar="Remover" carregando={excluindo} aoCancelar={() => setExcluir(null)} aoConfirmar={remover} texto={`Remover o modelo "${excluir.rotuloFinalidade}"? As mensagens passam a usar o padrão do sistema.`} />}
    </Pagina>
  );
}
