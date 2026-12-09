import { useState } from 'react';
import Footer from '../../components/Footer/Footer.jsx';
import logoLm7 from '../../assets/images/logo.png';
import '../auth/Login/PaginaLogin.css';   // fundo azul, brilhos e cores do tema
import './PaginaVitrine.css';

const ABAS_PADRAO = [
  { id: 'individual', rotulo: 'Individual' },
  { id: 'empresas', rotulo: 'Empresas e grandes organizações' },
];

/**
 * Moldura vazia de um plano (vidro + brilhos animados nas bordas).
 * Use dentro da vitrine e coloque o conteúdo do plano como children.
 *   <SlotPlano>...seu conteúdo...</SlotPlano>
 */
export function SlotPlano({ children, className = '' }) {
  return (
    <article className={`vitrine-slot ${className}`}>
      <span className="login-glow login-glow--top" aria-hidden="true"></span>
      <span className="login-glow login-glow--bottom" aria-hidden="true"></span>
      <span className="login-glow login-glow--left" aria-hidden="true"></span>
      <span className="login-glow login-glow--right" aria-hidden="true"></span>
      {children}
    </article>
  );
}

/**
 * Vitrine de planos (só a estrutura: título, abas e a área dos slots).
 *
 * children  -> o que aparece na área dos slots. Pode ser:
 *              • elementos:  <SlotPlano/> <SlotPlano/> ...
 *              • função:     (abaAtiva) => ( ... )   (conteúdo diferente por aba)
 * Sem children, a área fica vazia.
 */
export default function PaginaVitrine({
  titulo = 'Preços',
  subtitulo = 'Confira os preços dos nossos planos individuais, Business e Enterprise.',
  abas = ABAS_PADRAO,
  abaInicial,
  aoMudarAba,
  children,
}) {
  const [abaAtiva, setAbaAtiva] = useState(abaInicial ?? abas[0]?.id);

  const escolherAba = (id) => {
    setAbaAtiva(id);
    if (aoMudarAba) aoMudarAba(id);
  };

  return (
    <div className="login-lm7 vitrine-lm7 min-h-screen w-full flex flex-col bg-bg">
      {/* Topo: logo à esquerda (volta para o login) */}
      <header className="w-full px-5 py-4 sm:px-8">
        <button
          type="button"
          onClick={() => { window.location.hash = '#login'; }}
          className="flex items-center gap-2"
          aria-label="Ir para o login"
        >
          <img src={logoLm7} alt="LM7" className="h-8 w-auto sm:h-9" draggable="false" />
          <span className="text-xs sm:text-sm font-semibold tracking-[0.2em] text-fg-muted">GESTOR</span>
        </button>
      </header>

      <main className="flex flex-1 flex-col items-center px-5 pb-12 pt-4 sm:px-8 sm:pt-8">
        <h1 className="vitrine-titulo text-4xl sm:text-5xl font-semibold tracking-tight text-center">{titulo}</h1>
        {subtitulo && <p className="mt-3 max-w-xl text-center text-sm sm:text-base text-fg-muted">{subtitulo}</p>}

        {abas.length > 1 && (
          <div className="vitrine-abas mt-8" role="tablist" aria-label="Tipo de plano">
            {abas.map((aba) => {
              const ativa = aba.id === abaAtiva;
              return (
                <button
                  key={aba.id}
                  type="button"
                  role="tab"
                  aria-selected={ativa}
                  onClick={() => escolherAba(aba.id)}
                  className={`rounded-xl px-4 py-2 text-sm font-medium transition-all focus:outline-none focus:ring-2 focus:ring-cyan-300 ${
                    ativa
                      ? 'bg-gradient-to-b from-cyan-300 to-sky-500 text-slate-900 shadow-[0_0_16px_rgba(0,190,255,0.45)]'
                      : 'text-fg-muted hover:text-fg'
                  }`}
                >
                  {aba.rotulo}
                </button>
              );
            })}
          </div>
        )}

        {/* Área dos slots: 1 coluna no celular, 2 no tablet, 4 no desktop */}
        <section className="mt-10 grid w-full max-w-6xl gap-5 sm:grid-cols-2 lg:grid-cols-4" aria-label="Planos">
          {typeof children === 'function' ? children(abaAtiva) : children}
        </section>
      </main>

      <Footer />
    </div>
  );
}