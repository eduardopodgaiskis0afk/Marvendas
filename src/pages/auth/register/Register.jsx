import { useEffect, useState } from 'react';
import { Zap, Mail, Lock, User, Eye, EyeOff, Loader2 } from 'lucide-react';
import Header from '../../../components/Header/Header.jsx';
import Footer from '../../../components/Footer/Footer.jsx';

function validarEmail(valor) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim());
}

function calcularForca(senha) {
  let pontos = 0;
  if (senha.length >= 8) pontos++;
  if (/[a-z]/i.test(senha) && /\d/.test(senha)) pontos++;
  if (/[A-Z]/.test(senha) && /[a-z]/.test(senha)) pontos++;
  if (/[^A-Za-z0-9]/.test(senha) && senha.length >= 10) pontos++;
  return pontos;
}

const CORES_FORCA = ['bg-rose-400', 'bg-amber-400', 'bg-violet-400', 'bg-emerald-400'];

export default function PaginaCadastro({ onCadastroSucesso }) {
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [aceitouTermos, setAceitouTermos] = useState(false);
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [mostrarConfirmar, setMostrarConfirmar] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [convite, setConvite] = useState('');
  // 'aberto' | 'convite' | 'fechado' — quem decide é o servidor
  const [modo, setModo] = useState('aberto');

  useEffect(() => {
    let cancelado = false;
    fetch('/api/cadastro/modo')
      .then((resposta) => (resposta.ok ? resposta.json() : null))
      .then((dados) => { if (!cancelado && dados?.modo) setModo(dados.modo); })
      .catch(() => { /* sem resposta: mantém 'aberto'; o servidor valida de qualquer forma */ });
    return () => { cancelado = true; };
  }, []);

  const forca = calcularForca(senha);

  const lidarComEnvio = async (evento) => {
    evento.preventDefault();
    setErro('');

    if (nome.trim().split(/\s+/).length < 2) {
      setErro('Informe seu nome e sobrenome.');
      return;
    }
    if (!validarEmail(email)) {
      setErro('Digite um e-mail válido, como nome@exemplo.com.');
      return;
    }
    if (senha.length < 8 || forca < 2) {
      setErro('A senha precisa ter 8 ou mais caracteres, com letras e números.');
      return;
    }
    if (senha !== confirmar) {
      setErro('As senhas não coincidem.');
      return;
    }
    if (!aceitouTermos) {
      setErro('Aceite os termos para continuar.');
      return;
    }
    if (modo === 'convite' && !convite.trim()) {
      setErro('Informe o código de convite.');
      return;
    }

    setCarregando(true);
    try {
      const resposta = await fetch('/api/cadastro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: nome.trim(),
          email: email.trim(),
          senha,
          ...(modo === 'convite' && { convite: convite.trim() }),
        }),
      });
      const dados = await resposta.json();

      if (!resposta.ok) {
        setErro(dados.erro || 'Não foi possível criar a conta.');
        return;
      }

      if (onCadastroSucesso) {
        onCadastroSucesso(); // Volta para a tela de login
      }
    } catch {
      setErro('Não foi possível conectar ao servidor. Tente novamente.');
    } finally {
      setCarregando(false);
    }
  };

  const campo =
    'w-full rounded-lg bg-slate-900 border border-slate-700 pl-10 pr-3 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-violet-500 transition-colors';

  return (
    <div className="min-h-screen w-full flex flex-col bg-slate-950">
      <Header
        textoPrefixo="Já tem conta? "
        textoAcao="Entrar"
        aoClicarAcao={() => {
          window.location.hash = '#login';
        }}
      />

      <main className="flex flex-1 items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm">
          <div className="relative mx-auto mb-8 flex h-16 w-16 items-center justify-center">
            <span className="absolute inline-flex h-full w-full rounded-full bg-violet-600 opacity-30 animate-ping motion-reduce:animate-none"></span>
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-violet-600">
              <Zap className="h-6 w-6 text-white" />
            </span>
          </div>

          <h2 className="font-serif text-3xl text-white text-center">Criar conta</h2>
          <p className="mt-2 text-slate-400 text-sm text-center">
            Cadastre-se para começar a carregar.
          </p>

          <form onSubmit={lidarComEnvio} className="mt-8 space-y-5">
            <div>
              <label htmlFor="nome" className="block text-sm text-slate-300 mb-1.5">
                Nome completo
              </label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  id="nome"
                  type="text"
                  autoComplete="name"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Seu nome"
                  className={campo}
                />
              </div>
            </div>

            <div>
              <label htmlFor="email" className="block text-sm text-slate-300 mb-1.5">
                E-mail
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@exemplo.com"
                  className={campo}
                />
              </div>
            </div>

            {modo === 'convite' && (
              <div>
                <label htmlFor="convite" className="block text-sm text-slate-300 mb-1.5">
                  Código de convite
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                  <input
                    id="convite"
                    type="text"
                    autoComplete="off"
                    value={convite}
                    onChange={(e) => setConvite(e.target.value)}
                    placeholder="Informado por quem convidou você"
                    className={campo}
                  />
                </div>
              </div>
            )}

            {modo === 'fechado' && (
              <p className="text-sm text-amber-400" role="status">
                O cadastro de novas contas está desativado no momento.
              </p>
            )}

            <div>
              <label htmlFor="senha" className="block text-sm text-slate-300 mb-1.5">
                Senha
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  id="senha"
                  type={mostrarSenha ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={senha}
                  onChange={(e) => setSenha(e.target.value)}
                  placeholder="Crie uma senha"
                  className={campo + ' pr-10'}
                />
                <button
                  type="button"
                  onClick={() => setMostrarSenha(!mostrarSenha)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors"
                  aria-label={mostrarSenha ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {mostrarSenha ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <div className="mt-2 flex gap-1" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <span
                    key={i}
                    className={`h-1 flex-1 rounded-full transition-colors ${
                      i < forca ? CORES_FORCA[forca - 1] : 'bg-slate-800'
                    }`}
                  />
                ))}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Use 8 ou mais caracteres, com letras e números.
              </p>
            </div>

            <div>
              <label htmlFor="confirmar" className="block text-sm text-slate-300 mb-1.5">
                Confirmar senha
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  id="confirmar"
                  type={mostrarConfirmar ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmar}
                  onChange={(e) => setConfirmar(e.target.value)}
                  placeholder="Repita a senha"
                  className={campo + ' pr-10'}
                />
                <button
                  type="button"
                  onClick={() => setMostrarConfirmar(!mostrarConfirmar)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors"
                  aria-label={mostrarConfirmar ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {mostrarConfirmar ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <label className="flex items-start gap-2 text-sm text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={aceitouTermos}
                onChange={(e) => setAceitouTermos(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-violet-600 focus:ring-2 focus:ring-violet-500"
              />
              <span>
                Li e aceito os{' '}
                <button type="button" className="text-violet-300 hover:text-violet-200">
                  Termos de uso
                </button>{' '}
                e a{' '}
                <button type="button" className="text-violet-300 hover:text-violet-200">
                  Política de privacidade
                </button>
                .
              </span>
            </label>

            {erro && (
              <p className="text-sm text-rose-400" role="alert">
                {erro}
              </p>
            )}

            <button
              type="submit"
              disabled={carregando || modo === 'fechado'}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-violet-600 py-2.5 text-sm font-medium text-white hover:bg-violet-500 focus:outline-none focus:ring-2 focus:ring-violet-400 focus:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
            >
              {carregando ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Criando conta...
                </>
              ) : (
                'Criar conta'
              )}
            </button>

            <p className="text-center text-sm text-slate-400">
              Já tem conta?{' '}
              <a href="#login" className="font-semibold text-violet-300 hover:text-violet-200">
                Entrar
              </a>
            </p>
          </form>
        </div>
      </main>

      <Footer />
    </div>
  );
}