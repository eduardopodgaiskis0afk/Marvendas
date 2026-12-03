import { useState } from 'react';
import { Mail, Lock, Eye, EyeOff, Loader2 } from 'lucide-react';
import Header from '../../../components/Header/Header.jsx';
import Footer from '../../../components/Footer/Footer.jsx';
import logoLm7 from '../../../assets/images/logo.png';
import animacaoLogin from '../../../assets/images/login-animation.gif';
import './PaginaLogin.css';
import PaginaLoginMobile from '../Paginalogin/PaginaLoginMobile.jsx';
import { useCelular } from '../Paginalogin/useCelular.js';

function validarEmail(valor) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim());
}

export default function PaginaLogin({ onLoginSucesso }) {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [lembrarMe, setLembrarMe] = useState(false);
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const celular = useCelular(); // tela menor que 640px: versão compacta, com o formulário logo no topo

  const lidarComEnvio = async (evento) => {
    evento.preventDefault();
    setErro('');

    if (!email || !senha) {
      setErro('Preencha e-mail e senha para continuar.');
      return;
    }

    if (!validarEmail(email)) {
      setErro('Digite um e-mail válido, como nome@exemplo.com.');
      return;
    }

    if (senha.length < 6) {
      setErro('A senha precisa ter no mínimo 6 caracteres.');
      return;
    }

    setCarregando(true);
    try {
      const resposta = await fetch('/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), senha, lembrar: lembrarMe }),
      });
      const dados = await resposta.json();

      if (!resposta.ok) {
        setErro(dados.erro || 'Não foi possível entrar.');
        return;
      }

      if (onLoginSucesso) {
        onLoginSucesso(dados); // dados = { id, nome, email }
      }
    } catch {
      setErro('Não foi possível conectar ao servidor. Tente novamente.');
    } finally {
      setCarregando(false);
    }
  };

  if (celular) return <PaginaLoginMobile onLoginSucesso={onLoginSucesso} />;

  return (
    <div className="login-lm7 min-h-screen w-full flex flex-col bg-bg">
      <Header />

      <main className="flex flex-1 flex-col items-center justify-center gap-10 px-6 py-10 sm:py-16 lg:flex-row lg:justify-between lg:gap-16 lg:px-[6%] mx-auto w-full max-w-[1500px]">
        {/* Coluna esquerda: GIF (login-animation.gif) + texto */}
        <section className="w-full max-w-[340px] sm:max-w-[460px] lg:max-w-[560px] text-center lg:text-left">
          <img
            src={animacaoLogin}
            alt="LM7 Gestor"
            className="login-hero-gif"
            draggable="false"
          />
          <p className="mt-4 lg:mt-10 text-fg text-sm sm:text-base lg:text-lg leading-relaxed">
            Gerencie melhor, comunique mais rápido. No LM7 GESTOR, você cadastra seus produtos,
            organiza seus clientes e dispara lembretes e mensagens pelo painel de automações — no
            piloto automático ou manualmente, com total praticidade.
          </p>
        </section>

        <div className="login-card w-full max-w-md lg:shrink-0">
          {/* Brilhos animados nas bordas do card */}
          <span className="login-glow login-glow--top" aria-hidden="true"></span>
          <span className="login-glow login-glow--bottom" aria-hidden="true"></span>
          <span className="login-glow login-glow--left" aria-hidden="true"></span>
          <span className="login-glow login-glow--right" aria-hidden="true"></span>

          <img src={logoLm7} alt="LM7" className="mx-auto mb-4 h-auto w-44 sm:w-52" draggable="false" />

          <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Entrar</h2>
          <p className="mt-2 text-fg-muted text-sm text-center">
            Acesse sua conta para gerenciar seus clientes e cobranças.
          </p>

          <form onSubmit={lidarComEnvio} className="mt-8 space-y-5">
            <div>
              <label htmlFor="email" className="block text-sm text-fg mb-1.5">
                E-mail
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-subtle" />
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@exemplo.com"
                  className="w-full rounded-lg bg-surface border border-line-strong pl-10 pr-3 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="senha" className="block text-sm text-fg">
                  Senha
                </label>
                <button
                  type="button"
                  onClick={() => {
                    window.location.hash = '#recuperar';
                  }}
                  className="text-xs text-primary-text hover:text-primary-text transition-colors"
                >
                  Esqueceu a senha?
                </button>
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-subtle" />
                <input
                  id="senha"
                  type={mostrarSenha ? 'text' : 'password'}
                  value={senha}
                  onChange={(e) => setSenha(e.target.value)}
                  placeholder="Digite sua senha"
                  className="w-full rounded-lg bg-surface border border-line-strong pl-10 pr-10 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setMostrarSenha(!mostrarSenha)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg transition-colors"
                  aria-label={mostrarSenha ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {mostrarSenha ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-fg-muted cursor-pointer select-none">
              <input
                type="checkbox"
                checked={lembrarMe}
                onChange={(e) => setLembrarMe(e.target.checked)}
                className="h-4 w-4 rounded border-line-strong bg-surface text-primary focus:ring-2 focus:ring-primary"
              />
              Lembrar de mim neste dispositivo
            </label>

            {erro && (
              <p className="text-sm text-danger" role="alert">
                {erro}
              </p>
            )}

            <button
              type="submit"
              disabled={carregando}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
            >
              {carregando ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Entrando…
                </>
              ) : (
                'Entrar'
              )}
            </button>
          </form>
          <p className="mt-6 text-center text-sm text-fg-muted">
            Quer conhecer o sistema?{' '}
            <button type="button" onClick={() => { window.location.hash = '#planos'; }} className="font-medium text-primary-text hover:underline">
              Ver planos
            </button>
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
}