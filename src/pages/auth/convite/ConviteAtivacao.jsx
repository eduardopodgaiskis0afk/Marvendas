import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, Lock, TriangleAlert, UserRoundCheck } from 'lucide-react';
import Header from '../../../components/Header/Header.jsx';
import Footer from '../../../components/Footer/Footer.jsx';
import { chamarApi } from '../../../api.js';

// O link do e-mail é  https://app/#convite/<token>. O token fica no FRAGMENTO: o navegador não o envia ao servidor, a logs de
// proxy nem ao Referer. É lido uma vez, guardado só em memória e removido da barra de endereço.
const lerToken = () => /^#convite\/([A-Za-z0-9_-]+)$/.exec(window.location.hash)?.[1] ?? '';
const CAMPO = 'w-full rounded-lg bg-surface border border-line-strong pl-10 pr-10 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors';

export default function ConviteAtivacao() {
  const [token] = useState(lerToken);
  const [convite, setConvite] = useState(null); // { nome, email, planoNome }
  const [invalido, setInvalido] = useState(!token);
  const [senha, setSenha] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [mostrar, setMostrar] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [concluido, setConcluido] = useState(false);

  useEffect(() => {
    if (window.location.hash.startsWith('#convite/')) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#convite`);
    if (!token) return undefined;
    let vivo = true;
    chamarApi('/api/convite/verificar', { metodo: 'POST', corpo: { token } }).then(({ ok, dados }) => { if (!vivo) return; if (ok) setConvite(dados); else setInvalido(true); });
    return () => { vivo = false; };
  }, [token]);

  const ir = (hash) => () => { window.location.hash = hash; };
  const enviar = async (e) => {
    e.preventDefault();
    setErro('');
    if (senha.length < 8) return setErro('A senha precisa ter 8 ou mais caracteres.');
    if (new TextEncoder().encode(senha).length > 72) return setErro('A senha pode ter no máximo 72 caracteres.');
    if (senha !== confirmar) return setErro('As senhas não coincidem.');
    setCarregando(true);
    const { ok, status, dados } = await chamarApi('/api/convite/aceitar', { metodo: 'POST', corpo: { token, senha } });
    setCarregando(false);
    if (ok) return setConcluido(true);
    if (status === 400 && /link/i.test(dados?.erro ?? '')) return setInvalido(true);
    return setErro(dados?.erro || 'Não foi possível criar a conta. Tente novamente.');
  };

  const botao = 'w-full rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 transition-colors';
  const icone = concluido ? <CheckCircle2 className="h-6 w-6 text-primary-fg" /> : invalido ? <TriangleAlert className="h-6 w-6 text-primary-fg" /> : <UserRoundCheck className="h-6 w-6 text-primary-fg" />;

  return (
    <div className="min-h-screen w-full flex flex-col bg-bg">
      <Header textoPrefixo="Já tem senha? " textoAcao="Entrar" aoClicarAcao={ir('#login')} />
      <main className="flex flex-1 items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm">
          <div className="relative mx-auto mb-8 flex h-16 w-16 items-center justify-center">
            <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-30 animate-ping motion-reduce:animate-none"></span>
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-primary">{icone}</span>
          </div>

          {concluido ? (
            <>
              <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Conta criada</h2>
              <p className="mt-2 text-fg-muted text-sm text-center">Pronto! Entre com o seu e-mail e a senha que você acabou de escolher.</p>
              <button type="button" onClick={ir('#login')} className={`mt-8 ${botao}`}>Ir para o login</button>
            </>
          ) : invalido ? (
            <>
              <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Link inválido</h2>
              <p className="mt-2 text-fg-muted text-sm text-center" role="alert">Este link não é válido ou já expirou. Peça um novo ao responsável pela sua conta.</p>
              <button type="button" onClick={ir('#login')} className={`mt-8 ${botao}`}>Ir para o login</button>
            </>
          ) : !convite ? (
            <p className="text-center text-sm text-fg-muted" role="status"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Conferindo o convite…</p>
          ) : (
            <>
              <h2 className="font-semibold tracking-tight text-3xl text-fg text-center">Escolha sua senha</h2>
              <p className="mt-2 text-fg-muted text-sm text-center">
                Olá, {convite.nome.split(' ')[0]}! Sua conta{convite.planoNome ? ` (${convite.planoNome})` : ''} está pronta. Você entra com <strong className="text-fg">{convite.email}</strong>.
              </p>
              <form onSubmit={enviar} className="mt-8 space-y-5" noValidate>
                <div>
                  <label htmlFor="senha" className="block text-sm text-fg mb-1.5">Senha</label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-subtle" />
                    <input id="senha" type={mostrar ? 'text' : 'password'} autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Mínimo de 8 caracteres" className={CAMPO} />
                    <button type="button" onClick={() => setMostrar((v) => !v)} aria-label={mostrar ? 'Ocultar senha' : 'Mostrar senha'} className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg transition-colors">{mostrar ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
                  </div>
                </div>
                <div>
                  <label htmlFor="confirmar" className="block text-sm text-fg mb-1.5">Confirmar senha</label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-subtle" />
                    <input id="confirmar" type={mostrar ? 'text' : 'password'} autoComplete="new-password" value={confirmar} onChange={(e) => setConfirmar(e.target.value)} placeholder="Repita a senha" className={CAMPO} />
                  </div>
                </div>
                <p className="text-xs text-fg-subtle">Só você conhece esta senha: nem a plataforma nem quem criou a sua conta consegue vê-la.</p>
                {erro && <p className="text-sm text-danger" role="alert">{erro}</p>}
                <button type="submit" disabled={carregando} className={`${botao} flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed`}>
                  {carregando ? (<><Loader2 className="h-4 w-4 animate-spin" />Criando...</>) : 'Criar minha conta'}
                </button>
              </form>
            </>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
