import { useCallback, useEffect, useState } from 'react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Botao, Selo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { descreverHistorico } from './servicos.js';

const ESTADOS = { PENDENTE: ['Pendente', 'alerta'], PAGA: ['Paga', 'sucesso'], CANCELADA: ['Cancelada', 'neutro'], REVISAO_MANUAL: ['Em revisão', 'perigo'], EXPIRADA: ['Expirada', 'neutro'] };
const MOTIVOS = { SUBSTITUIDA: 'substituída por uma nova', SUSPENSAO: 'serviço suspenso', CANCELAMENTO_SERVICO: 'serviço cancelado' };
const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };

// Histórico de alterações e cobranças de UM serviço (somente leitura; nada aqui pode ser apagado).
export default function DetalheServico({ servico: k, aoFechar }) {
  const [aba, setAba] = useState('historico');
  const [historico, setHistorico] = useState(null);
  const [cobrancas, setCobrancas] = useState(null); // null = carregando; false = sem permissão
  const [erro, setErro] = useState('');
  const fechar = useCallback(() => aoFechar(), [aoFechar]);

  useEffect(() => {
    let cancelado = false;
    chamarApi(`/api/contratacoes/${k.id}/historico`).then(({ ok, dados }) => {
      if (cancelado) return;
      if (ok) setHistorico([...dados].reverse()); else setErro(dados?.erro || 'Não foi possível carregar o histórico.');
    });
    chamarApi(`/api/contratacoes/${k.id}/cobrancas`).then(({ ok, dados }) => { if (!cancelado) setCobrancas(ok ? dados : false); });
    return () => { cancelado = true; };
  }, [k.id]);

  const abas = [{ id: 'historico', rotulo: 'Histórico' }, ...(cobrancas === false ? [] : [{ id: 'cobrancas', rotulo: 'Cobranças' }])];
  return (
    <Modal titulo={k.nomeServico} descricao="Tudo o que aconteceu com este serviço." aoFechar={fechar} largura="max-w-2xl" rodape={<Botao variante="neutro" onClick={fechar}>Fechar</Botao>}>
      <div role="tablist" aria-label="Detalhes do serviço" className="mb-4 inline-flex rounded-lg border border-line bg-surface p-0.5">
        {abas.map((a) => (
          <button key={a.id} type="button" role="tab" aria-selected={aba === a.id} onClick={() => setAba(a.id)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${aba === a.id ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:text-fg'}`}>{a.rotulo}</button>
        ))}
      </div>

      {aba === 'historico' && (
        erro ? <p className="text-sm text-danger" role="alert">{erro}</p>
          : historico === null ? <p className="text-sm text-fg-muted" role="status">Carregando…</p>
            : historico.length === 0 ? <p className="text-sm text-fg-muted">Sem registros: este serviço acompanha o cadastro do cliente.</p>
              : (
                <ol className="space-y-3">
                  {historico.map((h) => { const d = descreverHistorico(h); return (
                    <li key={h.id} className="rounded-xl border border-line px-4 py-3 text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium text-fg">{d.titulo}</span><span className="text-xs text-fg-subtle">{quando(h.em)}</span></div>
                      {d.detalhe && <p className="mt-0.5 text-fg-muted">{d.detalhe}</p>}
                    </li>
                  ); })}
                </ol>
              )
      )}

      {aba === 'cobrancas' && (
        cobrancas === null ? <p className="text-sm text-fg-muted" role="status">Carregando…</p>
          : cobrancas.length === 0 ? <p className="text-sm text-fg-muted">Nenhuma cobrança gerada ainda. Ela nasce na data do primeiro aviso.</p>
            : (
              <ul className="divide-y divide-line text-sm">
                {cobrancas.map((c) => { const [rotulo, tom] = ESTADOS[c.estado] ?? [c.estado, 'neutro']; return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span><span className="font-medium text-fg">Vence em {formatarData(c.vencimento)}</span><span className="ml-2 text-fg-muted">{formatarReais(c.valorCentavos)}</span></span>
                    <span className="flex items-center gap-2">
                      {c.canceladaMotivo && <span className="text-xs text-fg-subtle">{MOTIVOS[c.canceladaMotivo] ?? c.canceladaMotivo}</span>}
                      <Selo tom={tom}>{rotulo}</Selo>
                    </span>
                  </li>
                ); })}
              </ul>
            )
      )}
    </Modal>
  );
}
