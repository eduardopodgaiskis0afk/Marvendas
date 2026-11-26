import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyRound, LogOut, Menu, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun, X, Zap } from 'lucide-react';
import Icone from './Icone.jsx';
import Paleta from './Paleta.jsx';
import { useTema } from './tema.js';

// Layout único do painel (revendedor e Super Admin): menu lateral (recolhível; gaveta no celular), barra superior com
// busca rápida, tema e menu do usuário. As telas entram em `children`. Quem decide acesso é o servidor.
const iniciais = (nome = '') => nome.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
const primeiroNome = (nome = '') => { const p = nome.trim().split(/\s+/)[0] || ''; return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase(); };

function lerRecolhido() { try { return localStorage.getItem('menu-recolhido') === '1'; } catch { return false; } }

function ListaMenu({ grupos, caminho, aoNavegar, recolhido, prefixo }) {
  return (
    <nav aria-label="Menu principal" className="flex-1 space-y-5 overflow-y-auto px-3 py-2">
      {grupos.map((g) => (
        <div key={g.grupo}>
          {!recolhido && <p className="px-3 pb-1.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">{g.grupo}</p>}
          <ul className="space-y-0.5">
            {g.itens.map((item) => {
              const ativo = caminho === item.caminho;
              return (
                <li key={item.id}>
                  <a
                    href={item.caminho === '/' ? prefixo || '/' : `${prefixo}${item.caminho}`} aria-current={ativo ? 'page' : undefined} title={recolhido ? item.rotulo : undefined} aria-label={recolhido ? item.rotulo : undefined}
                    onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); aoNavegar(item.caminho); }}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${recolhido ? 'justify-center' : ''} ${ativo ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:bg-surface-2 hover:text-fg'}`}
                  >
                    <Icone nome={item.icone} Personalizado={item.Icone} className="h-[18px] w-[18px] shrink-0" />
                    {!recolhido && <span className="truncate">{item.rotulo}</span>}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Marca({ nome, recolhido }) {
  return (
    <div className={`flex items-center gap-2.5 px-5 py-4 ${recolhido ? 'justify-center px-0' : ''}`}>
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-fg"><Zap className="h-[18px] w-[18px]" aria-hidden="true" /></span>
      {!recolhido && <span className="text-lg font-semibold tracking-tight text-fg">{nome}</span>}
    </div>
  );
}

export default function Shell({ usuario, grupos, caminho, aoNavegar, aoSair, aoAlterarSenha, marca = 'Recarga', papelRotulo, prefixo = '', acoesTopo = null, children }) {
  const { tema, alternar } = useTema();
  const [recolhido, setRecolhido] = useState(lerRecolhido);
  const [gaveta, setGaveta] = useState(false);
  const [paleta, setPaleta] = useState(false);
  const [menuUsuario, setMenuUsuario] = useState(false);
  const areaUsuario = useRef(null);

  const itensPaleta = useMemo(() => grupos.flatMap((g) => g.itens.map((i) => ({ ...i, grupo: g.grupo }))), [grupos]);

  useEffect(() => {
    const aoTeclar = (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === '/' || e.key.toLowerCase() === 'k')) { e.preventDefault(); setPaleta((a) => !a); }
    };
    document.addEventListener('keydown', aoTeclar);
    return () => document.removeEventListener('keydown', aoTeclar);
  }, []);

  useEffect(() => {
    if (!menuUsuario) return undefined;
    const fora = (e) => { if (areaUsuario.current && !areaUsuario.current.contains(e.target)) setMenuUsuario(false); };
    const esc = (e) => { if (e.key === 'Escape') setMenuUsuario(false); };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc); };
  }, [menuUsuario]);

  const alternarRecolhido = () => {
    const novo = !recolhido;
    setRecolhido(novo);
    try { localStorage.setItem('menu-recolhido', novo ? '1' : '0'); } catch { /* sem armazenamento */ }
  };
  const navegar = (destino) => { setGaveta(false); setPaleta(false); aoNavegar(destino); };

  return (
    <div className="min-h-screen bg-bg text-fg">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-fg">Pular para o conteúdo</a>

      <aside className={`fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-line bg-surface transition-[width] lg:flex ${recolhido ? 'w-[72px]' : 'w-64'}`}>
        <Marca nome={marca} recolhido={recolhido} />
        <ListaMenu grupos={grupos} caminho={caminho} aoNavegar={navegar} recolhido={recolhido} prefixo={prefixo} />
        <div className="border-t border-line p-3">
          <button type="button" onClick={alternarRecolhido} aria-label={recolhido ? 'Expandir menu' : 'Recolher menu'} className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-fg-muted hover:bg-surface-2 hover:text-fg ${recolhido ? 'justify-center' : ''}`}>
            {recolhido ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <><PanelLeftClose className="h-[18px] w-[18px]" />Recolher</>}
          </button>
        </div>
      </aside>

      {gaveta && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="fixed inset-0 bg-overlay/60" onClick={() => setGaveta(false)} aria-hidden="true" />
          <div className="fixed inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-surface shadow-pop" role="dialog" aria-modal="true" aria-label="Menu">
            <div className="flex items-center justify-between pr-3">
              <Marca nome={marca} />
              <button type="button" onClick={() => setGaveta(false)} aria-label="Fechar menu" className="rounded-lg p-2 text-fg-muted hover:bg-surface-2"><X className="h-5 w-5" /></button>
            </div>
            <ListaMenu grupos={grupos} caminho={caminho} aoNavegar={navegar} recolhido={false} prefixo={prefixo} />
          </div>
        </div>
      )}

      <div className={`transition-[padding] ${recolhido ? 'lg:pl-[72px]' : 'lg:pl-64'}`}>
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-surface/90 px-4 py-3 backdrop-blur sm:px-6">
          <button type="button" onClick={() => setGaveta(true)} aria-label="Abrir menu" className="rounded-lg p-2 text-fg-muted hover:bg-surface-2 lg:hidden"><Menu className="h-5 w-5" /></button>
          <button type="button" onClick={() => setPaleta(true)} className="flex min-w-0 max-w-xl flex-1 items-center gap-3 rounded-lg border border-line bg-bg px-3 py-2 text-left text-sm text-fg-subtle hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1 truncate">Pesquisar</span>
            <kbd className="hidden rounded border border-line px-1.5 py-0.5 text-xs sm:inline">Ctrl+/</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1">
            {acoesTopo}
            <button type="button" onClick={alternar} aria-label={tema === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'} title={tema === 'dark' ? 'Tema claro' : 'Tema escuro'} className="rounded-lg p-2 text-fg-muted hover:bg-surface-2 hover:text-fg">
              {tema === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
            <div className="relative" ref={areaUsuario}>
              <button type="button" onClick={() => setMenuUsuario((a) => !a)} aria-haspopup="menu" aria-expanded={menuUsuario} className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-text">{iniciais(usuario?.nome)}</span>
                <span className="hidden text-left sm:block"><span className="block text-sm font-medium leading-tight text-fg">{primeiroNome(usuario?.nome)}</span><span className="block text-xs leading-tight text-fg-subtle">{papelRotulo}</span></span>
              </button>
              {menuUsuario && (
                <div role="menu" className="absolute right-0 mt-2 w-56 rounded-xl border border-line bg-surface p-1.5 shadow-pop">
                  <div className="border-b border-line px-3 py-2"><p className="truncate text-sm font-medium text-fg">{usuario?.nome}</p><p className="truncate text-xs text-fg-subtle">{usuario?.email}</p></div>
                  <button role="menuitem" type="button" onClick={() => { setMenuUsuario(false); aoAlterarSenha(); }} className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-fg hover:bg-surface-2"><KeyRound className="h-4 w-4" aria-hidden="true" />Alterar senha</button>
                  <button role="menuitem" type="button" onClick={() => { setMenuUsuario(false); aoSair(); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-fg hover:bg-surface-2"><LogOut className="h-4 w-4" aria-hidden="true" />Sair</button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main id="conteudo" tabIndex={-1} className="mx-auto max-w-7xl px-4 py-6 focus:outline-none sm:px-6 lg:px-8 lg:py-8">{children}</main>
        <footer className="px-6 pb-6 text-center text-xs text-fg-subtle">© {new Date().getFullYear()} {marca}</footer>
      </div>

      {paleta && <Paleta itens={itensPaleta} aoEscolher={(i) => navegar(i.caminho)} aoFechar={() => setPaleta(false)} />}
    </div>
  );
}
