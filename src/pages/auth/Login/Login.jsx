import { useState } from 'react';
import { Zap, Mail, Lock, Eye, EyeOff, Loader2 } from 'lucide-react';
import Header from '../../../components/Header/Header.jsx';
import Footer from '../../../components/Footer/Footer.jsx';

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
    <div className="min-h-screen w-full flex flex-col bg-bg">
      <Header />

      <main className="flex flex-1 items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm">
          <div className="relative mx-auto mb-8 flex h-16 w-16 items-center justify-center">
            <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-30 animate-ping motion-reduce:animate-none"></span>
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-primary">
              <Zap className="h-6 w-6 text-primary-fg" />
            </span>
          </div>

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