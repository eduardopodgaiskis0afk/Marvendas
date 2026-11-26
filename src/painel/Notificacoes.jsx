import { useCallback, useEffect, useState } from 'react';
import { BellRing, CheckCheck, RefreshCw } from 'lucide-react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Cartao, Pagina, Selo, Vazio } from '../ui/blocos.jsx';
import { avisarNotificacoes } from './notificacoes-evento.js';

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
const FILTROS = [{ id: 'todas', rotulo: 'Todas' }, { id: 'naoLidas', rotulo: 'Não lidas' }];

// Avisos do painel ("o cliente renovou"). O texto vem pronto do servidor (dia da semana, data e hora no fuso da empresa).
export default function Notificacoes() {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState('todas');
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    const { ok, dados: d } = await chamarApi(`/api/notificacoes?limite=100${filtro === 'naoLidas' ? '&naoLidas=1' : ''}`);
    if (ok) { setDados(d); setErro(''); } else setErro(d?.erro || 'Não foi possível carregar as notificações.');
  }, [filtro]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial dos dados da tela
  useEffect(() => { carregar(); }, [carregar]);

  const marcar = async (n) => {
    if (n.lida) return;
    const { ok } = await chamarApi(`/api/notificacoes/${n.id}/lida`, { metodo: 'POST', corpo: {} });
    if (ok) { await carregar(); avisarNotificacoes(); }
  };
  const marcarTodas = async () => {
    setOcupado(true);
    const { ok } = await chamarApi('/api/notificacoes/lidas', { metodo: 'POST', corpo: {} });
    setOcupado(false);
    if (ok) { await carregar(); avisarNotificacoes(); }
  };

  return (
    <Pagina
      titulo="Notificações"
      descricao="O que aconteceu na sua conta, como renovações de clientes."
      acoes={<><Botao variante="neutro" onClick={carregar}><RefreshCw className="h-4 w-4" aria-hidden="true" />Atualizar</Botao><Botao variante="neutro" carregando={ocupado} disabled={!dados || dados.naoLidas === 0} onClick={marcarTodas}><CheckCheck className="h-4 w-4" aria-hidden="true" />Marcar todas como lidas</Botao></>}
    >
      <div role="tablist" aria-label="Filtro" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
        {FILTROS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filtro === f.id} onClick={() => setFiltro(f.id)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${filtro === f.id ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:text-fg'}`}>
            {f.rotulo}{f.id === 'naoLidas' && dados && dados.naoLidas > 0 ? ` (${dados.naoLidas})` : ''}
          </button>
        ))}
      </div>

      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {!erro && !dados && <p className="text-sm text-fg-muted" role="status">Carregando…</p>}
      {dados && (
        <Cartao semPadding>
          {dados.itens.length === 0 ? (
            <Vazio Icone={BellRing} titulo={filtro === 'naoLidas' ? 'Nada novo por aqui' : 'Nenhuma notificação ainda'} texto={filtro === 'naoLidas' ? 'Você já leu tudo.' : 'Quando um cliente renovar, o aviso aparece aqui.'} />
          ) : (
            <ul className="divide-y divide-line">
              {dados.itens.map((n) => (
                <li key={n.id} className={`flex items-start gap-3 px-5 py-4 ${n.lida ? '' : 'bg-primary-soft/40'}`}>
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.lida ? 'bg-transparent' : 'bg-primary'}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium text-fg">{n.titulo}</span>{!n.lida && <Selo tom="primario">Nova</Selo>}</div>
                    <p className="mt-0.5 text-sm text-fg-muted">{n.texto}</p>
                    <p className="mt-1 text-xs text-fg-subtle">Registrado em {quando(n.criadaEm)}</p>
                  </div>
                  {!n.lida && <Botao variante="fantasma" onClick={() => marcar(n)}>Marcar como lida</Botao>}
                </li>
              ))}
            </ul>
          )}
        </Cartao>
      )}
    </Pagina>
  );
}
