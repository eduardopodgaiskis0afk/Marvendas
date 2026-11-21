import { useEffect, useState } from 'react';
import { KeyRound, Loader2, X } from 'lucide-react';
import { chamarApi } from '../api.js';

// Troca de senha com a pessoa logada. Pede a senha ATUAL (sessão roubada não basta para trocar a senha),
// e ao concluir o servidor encerra todas as outras sessões e avisa por e-mail.
export default function AlterarSenha({ aoFechar }) {
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [concluido, setConcluido] = useState(false);

  useEffect(() => {
    const aoTeclar = (e) => { if (e.key === 'Escape') aoFechar(); };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [aoFechar]);

  const salvar = async (evento) => {
    evento.preventDefault();
    setErro('');
    if (!atual) return setErro('Informe a senha atual.');
    if (nova.length < 8) return setErro('A nova senha precisa ter 8 ou mais caracteres.');
    if (new TextEncoder().encode(nova).length > 72) return setErro('A senha pode ter no máximo 72 caracteres.');
    if (nova === atual) return setErro('A nova senha precisa ser diferente da atual.');
    if (nova !== confirmar) return setErro('As senhas não coincidem.');

    setCarregando(true);
    const { ok, dados } = await chamarApi('/api/senha/alterar', { metodo: 'POST', corpo: { senhaAtual: atual, novaSenha: nova } });
    setCarregando(false);

    if (!ok) return setErro(dados?.erro || 'Não foi possível alterar a senha.');
    return setConcluido(true);
  };

  const campo = 'w-full rounded-lg bg-surface border border-line-strong px-3 py-2.5 text-sm text-fg placeholder-fg-subtle focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary transition-colors';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/60 p-4" onClick={aoFechar}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Alterar senha"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-xl"
      >
        <button type="button" onClick={aoFechar} aria-label="Fechar" className="absolute right-3 top-3 text-fg-subtle transition-colors hover:text-fg">
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-2">
            <KeyRound className="h-4 w-4 text-primary-text" />
          </span>
          <h2 className="font-semibold tracking-tight text-xl text-fg">Alterar senha</h2>
        </div>

        {concluido ? (
          <div className="mt-5">
            <p className="text-sm text-fg" role="status">
              Senha alterada. Por segurança, as outras sessões abertas foram encerradas e enviamos um aviso para o seu e-mail.
            </p>
            <button type="button" onClick={aoFechar} className="mt-5 w-full rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover transition-colors">
              Fechar
            </button>
          </div>
        ) : (
          <form onSubmit={salvar} className="mt-5 space-y-4" noValidate>
            <div>
              <label htmlFor="senhaAtual" className="block text-sm text-fg mb-1.5">Senha atual</label>
              <input id="senhaAtual" type="password" autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} className={campo} />
            </div>
            <div>
              <label htmlFor="senhaNova" className="block text-sm text-fg mb-1.5">Nova senha</label>
              <input id="senhaNova" type="password" autoComplete="new-password" value={nova} onChange={(e) => setNova(e.target.value)} placeholder="Mínimo de 8 caracteres" className={campo} />
            </div>
            <div>
              <label htmlFor="senhaConfirmar" className="block text-sm text-fg mb-1.5">Confirmar nova senha</label>
              <input id="senhaConfirmar" type="password" autoComplete="new-password" value={confirmar} onChange={(e) => setConfirmar(e.target.value)} className={campo} />
            </div>

            {erro && <p className="text-sm text-danger" role="alert">{erro}</p>}

            <button
              type="submit"
              disabled={carregando}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-fg hover:bg-primary-hover disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
            >
              {carregando ? (<><Loader2 className="h-4 w-4 animate-spin" />Salvando...</>) : 'Salvar nova senha'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
