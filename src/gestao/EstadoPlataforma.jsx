import { useCallback, useEffect, useState } from 'react';
import { Aviso, Botao, Cartao, Pagina, Selo } from '../ui/blocos.jsx';
import { chamar } from './api.js';

const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');
const SimNao = ({ v }) => <Selo tom={v ? 'sucesso' : 'neutro'}>{v ? 'Sim' : 'Não'}</Selo>;

// O7: estado da PLATAFORMA (Super ADM). Só metadados e números por conta: nada de clientes, mensagens ou credenciais.
export default function EstadoPlataforma() {
  const [e, setE] = useState(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(async () => {
    const r = await chamar('GET', '/estado');
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return; }
    if (r.ok) { setE(r.dados); setErro(''); } else setErro(r.dados.erro || 'Não foi possível carregar.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { const t = setInterval(carregar, 30_000); return () => clearInterval(t); }, [carregar]);

  return (
    <Pagina titulo="Estado da plataforma" descricao="Situação real de cada serviço e de cada conta. Só metadados e números." acoes={<Botao variante="neutro" onClick={carregar}>Atualizar</Botao>}>
      {erro && <Aviso tom="perigo">{erro}</Aviso>}
      {!e ? <p className="text-sm text-fg-muted">Carregando…</p> : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <Cartao titulo="Automação (worker)">
              <Selo tom={e.worker.ativo ? 'sucesso' : 'perigo'}>{e.worker.ativo ? 'Ativa' : 'Parada'}</Selo>
              <p className="mt-2 text-sm text-fg-muted">Último sinal: {quando(e.worker.ultimoSinal)}</p>
            </Cartao>
            <Cartao titulo="Evolution global">
              <Selo tom={e.evolution.estado === 'OK' ? 'sucesso' : 'alerta'}>{e.evolution.rotulo}</Selo>
              <p className="mt-2 text-sm text-fg-muted">Última verificação: {quando(e.evolution.verificadaEm)}</p>
            </Cartao>
            <Cartao titulo="Pausa geral do WhatsApp">
              <Selo tom={e.pausaGlobal ? 'alerta' : 'sucesso'}>{e.pausaGlobal ? 'Ativa' : 'Desligada'}</Selo>
              {e.pausaGlobal && <p className="mt-2 text-sm text-fg-muted">Desde {quando(e.pausaGlobal.em)} · {e.pausaGlobal.motivo}</p>}
            </Cartao>
          </div>
          <p className="text-sm text-fg-muted">
            {e.resumo.ativas} de {e.resumo.contas} contas ativas · {e.resumo.comWhatsapp} com WhatsApp conectado · {e.resumo.comPagamento} com pagamento configurado · {e.resumo.bloqueadas} bloqueadas ·
            {' '}{e.resumo.enviadas24h} mensagens enviadas e {e.resumo.falhas24h} falhas nas últimas 24 h
          </p>
          <Cartao semPadding>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[48rem] text-left text-sm">
                <caption className="sr-only">Estado por conta</caption>
                <thead className="border-b border-line text-xs uppercase tracking-wide text-fg-subtle">
                  <tr><th scope="col" className="px-5 py-3">Conta</th><th scope="col" className="px-3 py-3">Situação</th><th scope="col" className="px-3 py-3">WhatsApp</th><th scope="col" className="px-3 py-3">Pagamento</th><th scope="col" className="px-3 py-3 text-right">Enviadas 24 h</th><th scope="col" className="px-3 py-3 text-right">Falhas 24 h</th><th scope="col" className="px-5 py-3">Atualizado</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {e.contas.map((c) => (
                    <tr key={c.id}>
                      <td className="px-5 py-3 font-medium text-fg">{c.nome}</td>
                      <td className="px-3 py-3">{c.status}</td>
                      <td className="px-3 py-3">{c.whatsappBloqueado ? <Selo tom="perigo">Bloqueado</Selo> : <SimNao v={c.whatsappConectado} />}</td>
                      <td className="px-3 py-3"><SimNao v={c.pagamentoConfigurado} /></td>
                      <td className="px-3 py-3 text-right tabular-nums">{c.envios ? c.envios.enviadas24h : '—'}</td>
                      <td className={`px-3 py-3 text-right tabular-nums ${c.envios?.falhas24h ? 'text-danger' : ''}`}>{c.envios ? c.envios.falhas24h : '—'}</td>
                      <td className="px-5 py-3 text-fg-muted">{c.envios ? quando(c.envios.atualizadoEm) : 'Aguardando o worker'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Cartao>
        </>
      )}
    </Pagina>
  );
}
