import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { chamarApi } from '../api.js';
import { irPara } from '../ui/roteador.js';
import { EVENTO_NOTIFICACOES } from './notificacoes-evento.js';

// Sino da barra superior: só a CONTAGEM de não lidas (consulta barata), atualizada a cada minuto, ao voltar para a aba
// e quando a tela de notificações marca algo como lido.

export default function Sino() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let vivo = true;
    const atualizar = async () => {
      const { ok, dados } = await chamarApi('/api/notificacoes/contagem');
      if (vivo && ok && Number.isInteger(dados?.naoLidas)) setN(dados.naoLidas);
    };
    atualizar();
    const t = setInterval(atualizar, 60_000);
    const aoVoltar = () => { if (document.visibilityState === 'visible') atualizar(); };
    document.addEventListener('visibilitychange', aoVoltar);
    window.addEventListener(EVENTO_NOTIFICACOES, atualizar);
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', aoVoltar); window.removeEventListener(EVENTO_NOTIFICACOES, atualizar); };
  }, []);
  return (
    <button type="button" onClick={() => irPara('/notificacoes')} aria-label={n > 0 ? `Notificações: ${n} não lida${n > 1 ? 's' : ''}` : 'Notificações'} title="Notificações" className="relative rounded-lg p-2 text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <Bell className="h-5 w-5" aria-hidden="true" />
      {n > 0 && <span className="absolute right-0.5 top-0.5 flex min-w-[1.1rem] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-4 text-bg" aria-hidden="true">{n > 99 ? '99+' : n}</span>}
    </button>
  );
}
