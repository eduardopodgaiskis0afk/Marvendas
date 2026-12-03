import { useState, useEffect } from 'react';
import { Mail, MailCheck, ArrowLeft, Loader2 } from 'lucide-react';
import Header from '../../../components/Header/Header.jsx';
import Footer from '../../../components/Footer/Footer.jsx';
import { chamarApi } from '../../../api.js';
import logoLm7 from '../../../assets/images/logo.png';
import '../Login/PaginaLogin.css'; // mesmo visual da tela de login

// O servidor só envia 1 e-mail a cada 2 minutos por conta (anti-bombardeio); a espera da tela acompanha isso
const ESPERA_REENVIO = 120; // segundos

function validarEmail(valor) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim());
}

export default function PaginaRecuperarSenha() {
  const [email, setEmail] = useState('');
  const [enviado, setEnviado] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [espera, setEspera] = useState(0);

  // Contagem regressiva para liberar o reenvio
  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  const voltarParaLogin = () => {
    window.location.hash = '#login';
  };

  const enviarLink = async () => {
    setCarregando(true);
    setErro('');
    // A resposta é a mesma exista ou não a conta (o servidor não revela), então a tela também não revela
    const { ok, dados } = await chamarApi('/api/senha/esqueci', { metodo: 'POST', corpo: { email: email.trim() } });
    setCarregando(false);
    if (!ok) {
      setEnviado(false);
      setErro(dados?.erro || 'Não foi possível enviar agora. Tente novamente em instantes.');
      return;
    }
    setEnviado(true);
    setEspera(ESPERA_REENVIO);
  };

  const lidarComEnvio = (evento) => {
    evento.preventDefault();
    setErro('');

    if (!email.trim()) {
      setErro('Digite o e-mail da sua conta.');
      return;
    }
    if (!validarEmail(email)) {
      setErro('Digite um e-mail válido, como nome@exemplo.com.');
      return;
    }
    enviarLink();
  };

  return (
    <div className="login-lm7 min-h-screen w-full flex flex-col bg-bg">
      <Header
        textoPrefixo="Lembrou a senha? "
        textoAcao="Entrar"
        aoClicarAcao={voltarParaLogin}
      />

      <main className="flex flex-1 items-center justify-center px-6 py-10 sm:py-16">
        <div className="login-card w-full max-w-md">
          {/* Brilhos animados nas bordas do card */}
          <span className="login-glow login-glow--top" aria-hidden="true"></span>
          <span className="login-glow login-glow--bottom" aria-hidden="true"></span>
          <span className="login-glow login-glow--left" aria-hidden="true"></span>
          <span className="login-glow login-glow--right" aria-hidden="true"></span>

          <img src={logoLm7} alt="LM7" className="mx-auto mb-4 h-auto w-44 sm:w-52" draggable="false" />

          {!enviado ? (
            <>
              <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Recuperar senha</h2>
              <p className="mt-2 text-fg-muted text-sm text-center">
                Digite seu e-mail e enviaremos um link para você criar uma nova senha.
              </p>

              <form onSubmit={lidarComEnvio} className="mt-8 space-y-5" noValidate>
                <div>
                  <label htmlFor="email" className="block text-sm text-fg mb-1.5">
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
                      className="w-full rounded-lg bg-surface border border-line-strong pl-10 pr-3 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors"
                    />
                  </div>
                </div>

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
                      Enviando...
                    </>
                  ) : (
                    'Enviar link'
                  )}
                </button>
              </form>
            </>
          ) : (
            <>
              <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-cyan-400/15 ring-1 ring-cyan-400/40">
                <MailCheck className="h-6 w-6 text-cyan-300" />
              </span>
              <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Verifique seu e-mail</h2>
              <p className="mt-2 text-fg-muted text-sm text-center">
                Se existir uma conta com <span className="text-fg">{email.trim()}</span>,
                você receberá um link para criar uma nova senha. Olhe também o spam.
              </p>

              <div className="mt-8 space-y-4">
                <button
                  type="button"
                  onClick={enviarLink}
                  disabled={espera > 0 || carregando}
                  className="w-full flex items-center justify-center gap-2 rounded-lg border border-cyan-400/50 bg-white/5 py-2.5 text-sm font-medium text-fg hover:border-cyan-300 focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {carregando ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Enviando...
                    </>
                  ) : espera > 0 ? (
                    `Reenviar link em ${espera}s`
                  ) : (
                    'Reenviar link'
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setEnviado(false);
                    setEspera(0);
                  }}
                  className="w-full text-center text-sm text-fg-muted hover:text-fg transition-colors"
                >
                  Usar outro e-mail
                </button>
              </div>
            </>
          )}

          <button
            type="button"
            onClick={voltarParaLogin}
            className="mt-8 mx-auto flex items-center gap-1.5 text-sm font-medium text-primary-text hover:text-primary-text transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar para o login
          </button>
        </div>
      </main>

      <Footer />
    </div>
  );
}