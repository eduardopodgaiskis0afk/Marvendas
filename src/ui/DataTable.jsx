import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Search } from 'lucide-react';
import { alternarSelecao, filtrar, ordenar, paginar } from './tabela.js';
import { Aviso, Botao, Vazio } from './blocos.jsx';

// Tabela de dados do painel: busca, ordenação, colunas visíveis (lembradas), paginação e seleção em lote.
// A lógica fica em tabela.js (testada); aqui só a interface.
const TAMANHOS = [10, 25, 50];

function colunasSalvas(prefsId, todas) {
  const padrao = todas.filter((c) => c.oculta !== true).map((c) => c.id);
  if (!prefsId) return new Set(padrao);
  try {
    const salvo = JSON.parse(localStorage.getItem(`colunas:${prefsId}`) ?? 'null');
    if (Array.isArray(salvo)) return new Set(salvo.filter((id) => todas.some((c) => c.id === id)));
  } catch { /* preferência ilegível: usa o padrão */ }
  return new Set(padrao);
}

export default function DataTable({
  colunas, linhas, chave, textoBusca, selecionavel = false, lote, barra, acoes, rotuloAcoes = 'Ações',
  carregando = false, erro = '', vazio, descricao, prefsId, porPaginaInicial = 10,
}) {
  const [busca, setBusca] = useState('');
  const [ordem, setOrdem] = useState(null); // { id, dir }
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(porPaginaInicial);
  const [selecionados, setSelecionados] = useState(() => new Set());
  const [visiveis, setVisiveis] = useState(() => colunasSalvas(prefsId, colunas));
  const [menuColunas, setMenuColunas] = useState(false);

  const mostradas = colunas.filter((c) => visiveis.has(c.id));
  const resultado = useMemo(() => {
    const achadas = textoBusca ? filtrar(linhas, busca, textoBusca) : linhas;
    const coluna = ordem && colunas.find((c) => c.id === ordem.id);
    return ordenar(achadas, coluna?.valor, ordem?.dir);
  }, [linhas, busca, ordem, colunas, textoBusca]);
  const pag = paginar(resultado, pagina, porPagina);
  const idsDaPagina = pag.itens.map(chave);
  const todosMarcados = idsDaPagina.length > 0 && idsDaPagina.every((id) => selecionados.has(id));

  const alternarOrdem = (id) => {
    setOrdem((atual) => (atual?.id !== id ? { id, dir: 'asc' } : atual.dir === 'asc' ? { id, dir: 'desc' } : null));
    setPagina(1);
  };
  const alternarColuna = (id) => {
    const novo = new Set(visiveis);
    if (novo.has(id)) { if (novo.size > 1) novo.delete(id); } else novo.add(id);
    setVisiveis(novo);
    if (prefsId) { try { localStorage.setItem(`colunas:${prefsId}`, JSON.stringify([...novo])); } catch { /* sem armazenamento */ } }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {barra}
        {selecionados.size > 0 && lote && (
          <div className="flex items-center gap-2 rounded-lg bg-primary-soft px-3 py-1.5 text-sm text-fg">
            <span>{selecionados.size} selecionado{selecionados.size > 1 ? 's' : ''}</span>
            {lote([...selecionados], () => setSelecionados(new Set()))}
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          {textoBusca && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
              <input
                type="search" value={busca} onChange={(e) => { setBusca(e.target.value); setPagina(1); }} placeholder="Buscar…" aria-label="Buscar na tabela"
                className="w-56 rounded-lg border border-line-strong bg-surface py-2 pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
            </div>
          )}
          <div className="relative">
            <Botao variante="neutro" onClick={() => setMenuColunas((a) => !a)} aria-expanded={menuColunas} aria-haspopup="true" title="Escolher colunas"><Columns3 className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">Colunas</span></Botao>
            {menuColunas && (
              <div className="absolute right-0 z-20 mt-2 w-56 rounded-xl border border-line bg-surface p-2 shadow-pop" role="group" aria-label="Colunas visíveis">
                {colunas.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-fg hover:bg-surface-2">
                    <input type="checkbox" checked={visiveis.has(c.id)} onChange={() => alternarColuna(c.id)} className="h-4 w-4 accent-[rgb(var(--primary))]" />
                    {c.rotulo}
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {erro && <Aviso tom="erro">{erro}</Aviso>}

      <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-cartao">
        <table className="w-full min-w-[640px] text-left text-sm">
          {descricao && <caption className="sr-only">{descricao}</caption>}
          <thead className="border-b border-line bg-surface-2">
            <tr>
              {selecionavel && (
                <th scope="col" className="w-10 px-4 py-3">
                  <input type="checkbox" aria-label="Selecionar todos desta página" checked={todosMarcados} onChange={(e) => setSelecionados(alternarSelecao(selecionados, idsDaPagina, e.target.checked))} className="h-4 w-4 accent-[rgb(var(--primary))]" />
                </th>
              )}
              {mostradas.map((c) => {
                const ativa = ordem?.id === c.id;
                return (
                  <th key={c.id} scope="col" aria-sort={ativa ? (ordem.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`px-4 py-3 text-xs font-semibold uppercase tracking-wide text-fg-subtle ${c.alinhar === 'right' ? 'text-right' : ''}`}>
                    {c.ordenavel === false || !c.valor ? c.rotulo : (
                      <button type="button" onClick={() => alternarOrdem(c.id)} className="inline-flex items-center gap-1 rounded uppercase tracking-wide hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                        {c.rotulo}
                        {ativa && (ordem.dir === 'asc' ? <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />)}
                      </button>
                    )}
                  </th>
                );
              })}
              {acoes && <th scope="col" className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-fg-subtle">{rotuloAcoes}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {carregando && Array.from({ length: 4 }, (_, i) => (
              <tr key={`esq-${i}`}>{Array.from({ length: mostradas.length + (selecionavel ? 1 : 0) + (acoes ? 1 : 0) }, (__, j) => <td key={j} className="px-4 py-4"><div className="h-4 animate-pulse rounded bg-surface-2" /></td>)}</tr>
            ))}
            {!carregando && pag.itens.map((linha) => {
              const id = chave(linha);
              return (
                <tr key={id} className={selecionados.has(id) ? 'bg-primary-soft/60' : 'hover:bg-surface-2/60'}>
                  {selecionavel && (
                    <td className="px-4 py-3"><input type="checkbox" aria-label="Selecionar linha" checked={selecionados.has(id)} onChange={() => setSelecionados(alternarSelecao(selecionados, id))} className="h-4 w-4 accent-[rgb(var(--primary))]" /></td>
                  )}
                  {mostradas.map((c) => <td key={c.id} className={`px-4 py-3 text-fg ${c.alinhar === 'right' ? 'text-right' : ''}`}>{c.render ? c.render(linha) : c.valor?.(linha) ?? '—'}</td>)}
                  {acoes && <td className="px-4 py-3"><div className="flex justify-end gap-1.5">{acoes(linha)}</div></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!carregando && pag.total === 0 && (
          busca.trim()
            ? <Vazio titulo="Nada encontrado" texto={`Nenhum resultado para “${busca.trim()}”.`} />
            : <Vazio titulo={vazio?.titulo ?? 'Nenhum registro'} texto={vazio?.texto} acao={vazio?.acao} />
        )}
      </div>

      {!carregando && pag.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-fg-muted">
          <p>Mostrando {pag.de}–{pag.ate} de {pag.total}</p>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2">
              Linhas
              <select value={porPagina} onChange={(e) => { setPorPagina(Number(e.target.value)); setPagina(1); }} className="rounded-lg border border-line-strong bg-surface px-2 py-1 text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                {TAMANHOS.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setPagina(pag.pagina - 1)} disabled={pag.pagina <= 1} aria-label="Página anterior" className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
              <span aria-live="polite" className="min-w-16 text-center text-fg">{pag.pagina} / {pag.paginas}</span>
              <button type="button" onClick={() => setPagina(pag.pagina + 1)} disabled={pag.pagina >= pag.paginas} aria-label="Próxima página" className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
