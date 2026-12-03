import { useState } from 'react';
import { Mail, Lock, Eye, EyeOff, Loader2 } from 'lucide-react';
import animacaoLogin from '../../../assets/images/login-animation.gif';
import '../Login/PaginaLogin.css'; // mesmo visual da tela de login

function validarEmail(valor) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim());
}

// Máscara que dissolve as bordas do GIF no fundo (logo "LM7 GESTOR" recortada ao centro)
const MASCARA_LOGO = 'radial-gradient(ellipse 58% 62% at 50% 50%, #000 75%, transparent 100%)';

export default function PaginaLoginMobile({ onLoginSucesso }) {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [lembrarMe, setLembrarMe] = useState(false);
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');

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

  return (
    <div className="login-lm7 flex min-h-[100dvh] w-full items-center justify-center bg-bg px-3 py-4">
      <div className="login-card w-full max-w-sm">
        {/* Brilhos animados nas bordas do card */}
        <span className="login-glow login-glow--top" aria-hidden="true"></span>
        <span className="login-glow login-glow--bottom" aria-hidden="true"></span>
        <span className="login-glow login-glow--left" aria-hidden="true"></span>
        <span className="login-glow login-glow--right" aria-hidden="true"></span>

        {/* Logo LM7 GESTOR animada (login-animation.gif), recortada para ocupar pouco espaço */}
        <img
          src={animacaoLogin}
          alt="LM7 Gestor"
          draggable="false"
          className="login-hero-gif mx-auto -mt-2 aspect-[640/170] w-full max-w-[290px] object-cover"
          style={{ WebkitMaskImage: MASCARA_LOGO, maskImage: MASCARA_LOGO }}
        />

        <h2 className="mt-1 font-semibold tracking-tight text-2xl text-fg text-center">Entrar</h2>
        <p className="mt-1 text-fg-muted text-xs text-center">
          Acesse sua conta para gerenciar seus clientes e cobranças.
        </p>

        <form onSubmit={lidarComEnvio} className="mt-5 space-y-3.5">
          <div>
            <label htmlFor="email" className="block text-xs text-fg mb-1">
              E-mail
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-subtle" />
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@exemplo.com"
                className="w-full rounded-lg bg-surface border border-line-strong pl-10 pr-3 py-2 text-base text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="senha" className="block text-xs text-fg">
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
                autoComplete="current-password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                placeholder="Digite sua senha"
                className="w-full rounded-lg bg-surface border border-line-strong pl-10 pr-10 py-2 text-base text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors"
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

          <label className="flex items-center gap-2 text-xs text-fg-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={lembrarMe}
              onChange={(e) => setLembrarMe(e.target.checked)}
              className="h-4 w-4 rounded border-line-strong bg-surface text-primary focus:ring-2 focus:ring-primary"
            />
            Lembrar de mim neste dispositivo
          </label>

          {erro && (
            <p className="text-xs text-danger" role="alert">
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

        <p className="mt-4 text-center text-xs text-fg-muted">
          Quer conhecer o sistema?{' '}
          <button type="button" onClick={() => { window.location.hash = '#planos'; }} className="font-medium text-primary-text hover:underline">
            Ver planos
          </button>
        </p>
        <p className="mt-2 text-center text-xs text-fg-muted">
          Não tem conta?{' '}
          <button type="button" onClick={() => { window.location.hash = '#cadastro'; }} className="font-medium text-primary-text hover:underline">
            Crie aqui
          </button>
        </p>
      </div>
    </div>
  );
}
