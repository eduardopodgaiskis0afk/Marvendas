import { useCallback, useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import { Aviso, Botao, Pagina, Selo } from '../ui/blocos.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { chamar } from './api.js';

// Textos PADRÃO do sistema: semeiam contas NOVAS (contas que já existem e textos personalizados não mudam).
const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';

export default function TextosPadrao() {
  const avisar = useToast();
  const [dados, setDados] = useState(null);
  const [erroCarga, setErroCarga] = useState('');
  const [editando, setEditando] = useState(null);
  const [texto, setTexto] = useState('');
  const [formato, setFormato] = useState('DD/MM/AAAA');
  const [previa, setPrevia] = useState({ texto: '', erro: '' });
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    const r = await chamar('GET', '/textos-padrao');
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return; }
    if (r.ok) { setDados(r.dados); setErroCarga(''); } else setErroCarga(r.dados.erro || 'Não foi possível carregar os textos.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);

  // Prévia ao vivo (com pequena espera para não chamar a cada letra)
  useEffect(() => {
    if (!editando) return undefined;
    let vivo = true;
    const t = setTimeout(async () => {
      const r = await chamar('POST', '/textos-padrao/previa', { conteudo: texto, formatoData: formato });
      if (vivo) setPrevia(r.ok ? { texto: r.dados.texto, erro: '' } : { texto: '', erro: r.dados.erro || 'Texto inválido.' });
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [editando, texto, formato]);

  const abrir = (t) => { setEditando(t); setTexto(t.conteudo); setErro(''); };

  const salvar = async () => {
    if (salvando) return;
    setSalvando(true); setErro('');
    const r = await chamar('PUT', `/textos-padrao/${editando.finalidade}`, { conteudo: texto, versao: editando.versao });
    setSalvando(false);
    if (!r.ok) { if (r.status === 409) carregar(); return setErro(r.dados.erro || 'Não foi possível salvar.'); }
    avisar('Texto salvo. Vale para contas novas.', 'sucesso');
    setEditando(null);
    return carregar();
  };
  const restaurar = async () => {
    setSalvando(true); setErro('');
    const r = await chamar('DELETE', `/textos-padrao/${editando.finalidade}`);
    setSalvando(false);
    if (!r.ok) return setErro(r.dados.erro || 'Não foi possível restaurar.');
    avisar('Voltou ao texto original do sistema.', 'sucesso');
    setEditando(null);
    return carregar();
  };

  const colunas = [
    { id: 'rotulo', rotulo: 'Quando é enviado', valor: (t) => t.rotulo, render: (t) => <span className="font-medium">{t.rotulo}</span> },
    { id: 'conteudo', rotulo: 'Texto', valor: (t) => t.conteudo, render: (t) => <span className="line-clamp-2 max-w-xl text-fg-muted">{t.conteudo}</span> },
    { id: 'situacao', rotulo: 'Situação', valor: (t) => (t.personalizado ? 1 : 0), render: (t) => <Selo tom={t.personalizado ? 'primario' : 'neutro'}>{t.personalizado ? 'Personalizado' : 'Original'}</Selo> },
  ];

  return (
    <Pagina titulo="Textos padrão" descricao="Mensagens que novas contas recebem de início. Contas que já existem e textos que o comprador personalizou não mudam.">
      <DataTable colunas={colunas} linhas={dados?.templates ?? []} chave={(t) => t.finalidade} carregando={dados === null && !erroCarga} erro={erroCarga} descricao="Textos padrão do sistema" prefsId="textos-padrao"
        vazio={{ titulo: 'Nenhum texto' }}
        acoes={(t) => <Botao variante="neutro" onClick={() => abrir(t)} title="Editar"><Pencil className="h-4 w-4" aria-hidden="true" /><span className="hidden lg:inline">Editar</span></Botao>} />
      {editando && (
        <Modal titulo={`Editar: ${editando.rotulo}`} descricao="Só variáveis da lista e {empresa} é obrigatória." aoFechar={() => setEditando(null)} largura="max-w-2xl"
          rodape={<>
            {editando.personalizado && <Botao variante="neutro" onClick={restaurar} disabled={salvando}>Restaurar original</Botao>}
            <Botao variante="neutro" onClick={() => setEditando(null)}>Cancelar</Botao>
            <Botao onClick={salvar} carregando={salvando} disabled={!texto.trim() || Boolean(previa.erro)}>Salvar texto</Botao>
          </>}>
          <div className="space-y-4">
            <div>
              <label htmlFor="tx-texto" className="mb-1.5 block text-sm font-medium text-fg">Texto</label>
              <textarea id="tx-texto" rows={5} value={texto} onChange={(e) => setTexto(e.target.value)} className={CLASSE} data-foco-inicial />
              <p className="mt-1 text-xs text-fg-muted">Variáveis: {dados.variaveis.map((v) => `{${v}}`).join(' ')}</p>
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-fg">Prévia (Carlos, academia)</span>
                <select aria-label="Formato da data na prévia" value={formato} onChange={(e) => setFormato(e.target.value)} className="rounded-md border border-line-strong bg-surface px-1.5 py-0.5 text-xs text-fg">
                  {dados.formatosData.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              {previa.erro ? <Aviso tom="erro">{previa.erro}</Aviso> : <p className="whitespace-pre-wrap rounded-lg border border-line bg-surface-2 p-3 text-sm text-fg" aria-live="polite">{previa.texto}</p>}
            </div>
            {erro && <Aviso tom="erro">{erro}</Aviso>}
          </div>
        </Modal>
      )}
    </Pagina>
  );
}
