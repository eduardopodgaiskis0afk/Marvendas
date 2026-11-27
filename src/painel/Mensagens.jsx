import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, CheckCheck, Clock, MessageSquare, RotateCcw, X } from 'lucide-react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Cartao, Pagina, Selo, Vazio } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import { useToast } from '../ui/toast.js';
import { ETAPAS, rotuloMotivo } from './mensagens-historico.js';

const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : null);

// O6: histórico de envios (por mensagem, com as etapas reais) e envios agendados. O texto das mensagens não aparece aqui.
export default function Mensagens() {
  const avisar = useToast();
  const [aba, setAba] = useState('historico');
  const [etapa, setEtapa] = useState('');
  const [pagina, setPagina] = useState(1);
  const [hist, setHist] = useState(null);
  const [agendadas, setAgendadas] = useState(null);
  const [erro, setErro] = useState('');
  const [cancelar, setCancelar] = useState(null);

  const carregar = useCallback(async () => {
    const p = new URLSearchParams({ pagina: String(pagina) });
    if (etapa) p.set('etapa', etapa);
    const [h, a] = await Promise.all([chamarApi(`/api/mensagens?${p}`), chamarApi('/api/mensagens/agendadas')]);
    if (h.ok) { setHist(h.dados); setErro(''); } else setErro(h.dados?.erro || 'Não foi possível carregar o histórico.');
    if (a.ok) setAgendadas(a.dados.itens);
  }, [etapa, pagina]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga dos dados da tela
  useEffect(() => { carregar(); }, [carregar]);

  const acao = async (caminho, sucesso) => {
    const { ok, dados } = await chamarApi(caminho, { metodo: 'POST', corpo: {} });
    if (ok) { avisar(sucesso, 'sucesso'); await carregar(); } else avisar(dados?.erro || 'Não foi possível concluir.', 'erro');
  };
  const totalPaginas = hist ? Math.max(1, Math.ceil(hist.total / hist.porPagina)) : 1;
  const pendentes = (agendadas ?? []).filter((a) => a.estado === 'AGENDADA').length;

  return (
    <Pagina titulo="Mensagens" descricao="Cada mensagem com o que aconteceu de verdade: pedida, aceita pelo WhatsApp, entregue e lida — ou o motivo de não ter saído.">
      <div role="tablist" aria-label="Seção" className="flex w-fit rounded-lg border border-line bg-surface p-0.5">
        {[['historico', 'Histórico'], ['agendadas', `Agendadas${pendentes ? ` (${pendentes})` : ''}`]].map(([id, rotulo]) => (
          <button key={id} type="button" role="tab" aria-selected={aba === id} onClick={() => setAba(id)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${aba === id ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:text-fg'}`}>{rotulo}</button>
        ))}
      </div>
      {erro && <Aviso tom="erro">{erro}</Aviso>}

      {aba === 'historico' && (
        <>
          <label className="flex w-fit items-center gap-2 text-sm text-fg">
            <span>Situação</span>
            <select value={etapa} onChange={(e) => { setEtapa(e.target.value); setPagina(1); }} className="rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm">
              <option value="">Todas</option>
              {Object.entries(ETAPAS).map(([id, e]) => <option key={id} value={id}>{e.rotulo}</option>)}
            </select>
          </label>
          {!hist ? <p className="text-sm text-fg-muted" role="status">Carregando…</p> : (
            <Cartao semPadding>
              {hist.itens.length === 0 ? <Vazio Icone={MessageSquare} titulo="Nenhuma mensagem aqui" texto="As mensagens enviadas (manuais e automáticas) aparecem nesta lista." /> : (
                <ul className="divide-y divide-line">
                  {hist.itens.map((m) => {
                    const e = ETAPAS[m.etapa] ?? { rotulo: m.etapa, tom: 'neutro' };
                    return (
                      <li key={m.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-sm">
                        <div className="min-w-0 space-y-1">
                          <p className="font-medium text-fg">{m.clienteNome}{m.servico ? <span className="font-normal text-fg-muted"> · {m.servico}</span> : null}</p>
                          <p className="text-fg-muted">{m.rotuloFinalidade} · {m.automatica ? 'automática' : 'manual'}{m.comImagem ? ' · com imagem' : ''}</p>
                          <ol className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-subtle" aria-label="Etapas">
                            <li className="flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" />Pedida {quando(m.solicitadaEm)}</li>
                            {m.aceitaEm && <li className="flex items-center gap-1"><Check className="h-3 w-3" aria-hidden="true" />Aceita {quando(m.aceitaEm)}</li>}
                            {m.entregueEm && <li className="flex items-center gap-1"><CheckCheck className="h-3 w-3" aria-hidden="true" />Entregue {quando(m.entregueEm)}</li>}
                            {m.lidaEm && <li className="flex items-center gap-1 text-primary-text"><CheckCheck className="h-3 w-3" aria-hidden="true" />Lida {quando(m.lidaEm)}</li>}
                          </ol>
                          {m.motivo && <p className="text-xs text-danger">{rotuloMotivo(m.motivo)}</p>}
                          {m.reprocessadaEm && <p className="text-xs text-fg-subtle">Reprocessamento pedido em {quando(m.reprocessadaEm)}: a automação tenta de novo na próxima passada, se este aviso ainda for o do dia.</p>}
                        </div>
                        <div className="flex flex-col items-end gap-2">
                          <Selo tom={e.tom}>{e.rotulo}</Selo>
                          {m.podeReprocessar && <Botao variante="neutro" onClick={() => acao(`/api/mensagens/${m.id}/reprocessar`, 'Pronto: a automação vai tentar de novo.')}><RotateCcw className="h-4 w-4" aria-hidden="true" />Reprocessar</Botao>}
                          {m.etapa === 'FALHOU' && !m.automatica && <span className="text-xs text-fg-subtle">Para tentar de novo, envie pela ficha do cliente.</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-fg-muted">
                <span>{hist.total} mensage{hist.total === 1 ? 'm' : 'ns'}</span>
                <span className="flex items-center gap-2">
                  <Botao variante="neutro" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>Anterior</Botao>
                  <span>{pagina} / {totalPaginas}</span>
                  <Botao variante="neutro" disabled={pagina >= totalPaginas} onClick={() => setPagina((p) => p + 1)}>Próxima</Botao>
                </span>
              </div>
            </Cartao>
          )}
          <p className="text-xs text-fg-subtle">"Entregue" e "lida" só aparecem quando o provedor de WhatsApp informa (e o cliente não desligou a confirmação de leitura).</p>
        </>
      )}

      {aba === 'agendadas' && (
        !agendadas ? <p className="text-sm text-fg-muted" role="status">Carregando…</p> : (
          <Cartao semPadding>
            {agendadas.length === 0 ? <Vazio Icone={CalendarClock} titulo="Nenhum envio agendado" texto='Para agendar, abra o cliente, clique em "Enviar mensagem" e escolha "Agendar".' /> : (
              <ul className="divide-y divide-line">
                {agendadas.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-sm">
                    <div className="space-y-1">
                      <p className="font-medium text-fg">{a.clienteNome}{a.servico ? <span className="font-normal text-fg-muted"> · {a.servico}</span> : null}</p>
                      <p className="text-fg-muted">{a.rotuloFinalidade} · para {quando(a.agendadaPara)}</p>
                      {a.motivo && <p className="text-xs text-danger">{rotuloMotivo(a.motivo)}</p>}
                    </div>
                    <div className="flex flex-col items-end gap-2">
                      <Selo tom={{ AGENDADA: 'primario', PROCESSANDO: 'alerta', ENVIADA: 'sucesso', FALHOU: 'perigo', BLOQUEADA: 'perigo', CANCELADA: 'neutro' }[a.estado]}>{{ AGENDADA: 'Agendada', PROCESSANDO: 'Saindo agora', ENVIADA: 'Enviada', FALHOU: 'Falhou', BLOQUEADA: 'Não enviada', CANCELADA: 'Cancelada' }[a.estado]}</Selo>
                      <div className="flex gap-2">
                        {a.podeTentarDeNovo && <Botao variante="neutro" onClick={() => acao(`/api/mensagens/agendadas/${a.id}/tentar-de-novo`, 'Envio de volta na fila.')}><RotateCcw className="h-4 w-4" aria-hidden="true" />Tentar de novo</Botao>}
                        {a.podeCancelar && <Botao variante="neutro" onClick={() => setCancelar(a)}><X className="h-4 w-4" aria-hidden="true" />Cancelar</Botao>}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Cartao>
        )
      )}

      {cancelar && (
        <Confirmar titulo={`Cancelar o envio para ${cancelar.clienteNome}?`} rotuloConfirmar="Cancelar envio" perigo
          texto={`O envio agendado para ${quando(cancelar.agendadaPara)} não sai e o texto é apagado.`}
          aoConfirmar={async () => { await acao(`/api/mensagens/agendadas/${cancelar.id}/cancelar`, 'Envio cancelado.'); setCancelar(null); }} aoCancelar={() => setCancelar(null)} />
      )}
    </Pagina>
  );
}
