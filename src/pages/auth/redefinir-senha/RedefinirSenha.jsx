import { useEffect, useState } from 'react';
import { KeyRound, Lock, Eye, EyeOff, Loader2, CheckCircle2, ArrowLeft, TriangleAlert } from 'lucide-react';
import Header from '../../../components/Header/Header.jsx';
import Footer from '../../../components/Footer/Footer.jsx';
import { chamarApi } from '../../../api.js';

// O link do e-mail é  https://app/#redefinir/<token>. O token fica no FRAGMENTO de propósito: o navegador
// não o envia ao servidor, nem a logs de proxy, nem no cabeçalho Referer. Aqui ele é lido uma vez, guardado só
// em memória e removido da barra de endereço (para não ir parar em capturas de tela, histórico ou compartilhamento).
function lerTokenDoFragmento() {
  const m = /^#redefinir\/([A-Za-z0-9_-]+)$/.exec(window.location.hash);
  return m ? m[1] : '';
}

export default function PaginaRedefinirSenha() {
  const [token] = useState(lerTokenDoFragmento);
  const [nova, setNova] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [mostrar, setMostrar] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [concluido, setConcluido] = useState(false);
  const [linkInvalido, setLinkInvalido] = useState(!token);

  useEffect(() => {
    if (window.location.hash.startsWith('#redefinir/')) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#redefinir`);
    }
  }, []);

  const ir = (hash) => () => { window.location.hash = hash; };

  const lidarComEnvio = async (evento) => {
    evento.preventDefault();
    setErro('');
    if (nova.length < 8) return setErro('A senha precisa ter 8 ou mais caracteres.');
    if (new TextEncoder().encode(nova).length > 72) return setErro('A senha pode ter no máximo 72 caracteres.');
    if (nova !== confirmar) return setErro('As senhas não coincidem.');

    setCarregando(true);
    const { ok, status, dados } = await chamarApi('/api/senha/redefinir', { metodo: 'POST', corpo: { token, novaSenha: nova } });
    setCarregando(false);

    if (ok) return setConcluido(true);
    // 400 com "link inválido" = vencido/usado/errado; 400 de senha fraca deixa tentar de novo (o link não é gasto)
    if (status === 400 && /link/i.test(dados?.erro ?? '')) return setLinkInvalido(true);
    return setErro(dados?.erro || 'Não foi possível redefinir a senha. Tente novamente.');
  };

  const campo = 'w-full rounded-lg bg-surface border border-line-strong pl-10 pr-10 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors';

  let icone = <KeyRound className="h-6 w-6 text-primary-fg" />;
  if (concluido) icone = <CheckCircle2 className="h-6 w-6 text-primary-fg" />;
  if (linkInvalido && !concluido) icone = <TriangleAlert className="h-6 w-6 text-primary-fg" />;

  return (
    <div className="min-h-screen w-full flex flex-col bg-bg">
      <Header textoPrefixo="Lembrou a senha? " textoAcao="Entrar" aoClicarAcao={ir('#login')} />

      <main className="flex flex-1 items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm">
          <div className="relative mx-auto mb-8 flex h-16 w-16 items-center justify-center">
            <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-30 animate-ping motion-reduce:animate-none"></span>
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-primary">{icone}</span>
          </div>

          {concluido ? (
            <>
              <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Senha alterada</h2>
              <p className="mt-2 text-fg-muted text-sm text-center">
                Pronto! Por segurança, todas as sessões abertas foram encerradas. Entre com a nova senha.
              </p>
              <button
                type="button"
                onClick={ir('#login')}
                className="mt-8 w-full rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 transition-colors"
              >
                Ir para o login
              </button>
            </>
          ) : linkInvalido ? (
            <>
              <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Link inválido</h2>
              <p className="mt-2 text-fg-muted text-sm text-center" role="alert">
                Este link não é válido ou já expirou. Os links valem por 30 minutos e só podem ser usados uma vez.
              </p>
              <button
                type="button"
                onClick={ir('#recuperar')}
                className="mt-8 w-full rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 transition-colors"
              >
                Pedir um novo link
              </button>
            </>
          ) : (
            <>
              <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Nova senha</h2>
              <p className="mt-2 text-fg-muted text-sm text-center">Escolha uma senha nova para a sua conta.</p>

              <form onSubmit={lidarComEnvio} className="mt-8 space-y-5" noValidate>
                <div>
                  <label htmlFor="nova" className="block text-sm text-fg mb-1.5">Nova senha</label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-subtle" />
                    <input
                      id="nova"
                      type={mostrar ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={nova}
                      onChange={(e) => setNova(e.target.value)}
                      placeholder="Mínimo de 8 caracteres"
                      className={campo}
                    />
                    <button
                      type="button"
                      onClick={() => setMostrar((v) => !v)}
                      aria-label={mostrar ? 'Ocultar senha' : 'Mostrar senha'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg transition-colors"
                    >
                      {mostrar ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="confirmar" className="block text-sm text-fg mb-1.5">Confirmar senha</label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-subtle" />
                    <input
                      id="confirmar"
                      type={mostrar ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmar}
                      onChange={(e) => setConfirmar(e.target.value)}
                      placeholder="Repita a senha"
                      className={campo}
                    />
                  </div>
                </div>

                {erro && <p className="text-sm text-danger" role="alert">{erro}</p>}

                <button
                  type="submit"
                  disabled={carregando}
                  className="w-full flex items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {carregando ? (<><Loader2 className="h-4 w-4 animate-spin" />Salvando...</>) : 'Salvar nova senha'}
                </button>
              </form>
            </>
          )}

          {!concluido && (
            <button
              type="button"
              onClick={ir('#login')}
              className="mt-8 mx-auto flex items-center gap-1.5 text-sm font-medium text-primary-text hover:text-primary-text transition-colors"
            >
              <ArrowLeft className="h-4 w-4" />
              Voltar para o login
            </button>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
