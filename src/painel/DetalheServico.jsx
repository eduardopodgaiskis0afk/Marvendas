import { useCallback, useEffect, useMemo, useState } from 'react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Send } from 'lucide-react';
import { Botao, Selo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { renovacoesDe, separarCobrancas } from './ficha.js';
import { descreverHistorico, resumoDaRecorrencia, rotuloStatus } from './servicos.js';

const ESTADOS = { PENDENTE: ['Pendente', 'alerta'], PAGA: ['Paga', 'sucesso'], CANCELADA: ['Cancelada', 'neutro'], REVISAO_MANUAL: ['Em revisão', 'perigo'], EXPIRADA: ['Expirada', 'neutro'] };
const MOTIVOS = { SUBSTITUIDA: 'substituída por uma nova', SUSPENSAO: 'serviço suspenso', CANCELAMENTO_SERVICO: 'serviço cancelado' };
const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
const dia = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }); };
const dataOuTraco = (v) => (v ? formatarData(v) : '—');

function Vazio({ children }) { return <p className="text-sm text-fg-muted">{children}</p>; }

// Detalhe de UM serviço (somente leitura; nada aqui pode ser apagado): resumo do contrato e, em abas, pagamentos, cobranças pendentes,
// renovações, todas as cobranças e o histórico de alterações. Os dados de dinheiro só aparecem para quem tem permissão financeira.
export default function DetalheServico({ servico: k, aoFechar, aoEnviarCobranca }) {
  const [historico, setHistorico] = useState(null);
  const [cobrancas, setCobrancas] = useState(null); // null = carregando; false = sem permissão
  const [erro, setErro] = useState('');
  const [aba, setAba] = useState(null);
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

  const { pagas, pendentes } = useMemo(() => separarCobrancas(cobrancas || []), [cobrancas]);
  const renovacoes = useMemo(() => renovacoesDe(historico), [historico]);
  const comDinheiro = cobrancas !== false;
  const abas = [
    ...(comDinheiro ? [{ id: 'pagamentos', rotulo: `Pagamentos${cobrancas ? ` (${pagas.length})` : ''}` }, { id: 'pendentes', rotulo: `Pendentes${cobrancas ? ` (${pendentes.length})` : ''}` }] : []),
    { id: 'renovacoes', rotulo: `Renovações${historico ? ` (${renovacoes.length})` : ''}` },
    ...(comDinheiro ? [{ id: 'cobrancas', rotulo: 'Todas as cobranças' }] : []),
    { id: 'historico', rotulo: 'Histórico' },
  ];
  const atual = aba ?? abas[0].id;
  const st = rotuloStatus(k.status);

  return (
    <Modal titulo={k.nomeServico} descricao="Contrato, pagamentos, cobranças pendentes e renovações deste serviço." aoFechar={fechar} largura="max-w-3xl" rodape={<>{aoEnviarCobranca && (k.status === 'ATIVA' || k.status === 'AGENDADA') && <Botao onClick={aoEnviarCobranca}><Send className="h-4 w-4" aria-hidden="true" />Enviar cobrança</Botao>}<Botao variante="neutro" onClick={fechar}>Fechar</Botao></>}>
      <dl className="mb-5 grid grid-cols-2 gap-4 rounded-xl border border-line bg-surface-2 p-4 text-sm sm:grid-cols-4">
        {[
          ['Valor', formatarReais(k.valorCentavos)], ['Início', dataOuTraco(k.inicio)], ['Próximo vencimento', dataOuTraco(k.proximoVencimento)],
          ['Validade', k.validadeDias ? `${k.validadeDias} dias` : '—'], ['Recorrência', resumoDaRecorrencia(k)],
        ].map(([r, v]) => <div key={r}><dt className="text-xs uppercase tracking-wide text-fg-subtle">{r}</dt><dd className="mt-1 font-medium text-fg">{v}</dd></div>)}
        <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Situação</dt><dd className="mt-1"><Selo tom={st.tom}>{st.texto}</Selo></dd></div>
      </dl>

      <div role="tablist" aria-label="Detalhes do serviço" className="mb-4 inline-flex flex-wrap rounded-lg border border-line bg-surface p-0.5">
        {abas.map((a) => (
          <button key={a.id} type="button" role="tab" aria-selected={atual === a.id} onClick={() => setAba(a.id)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${atual === a.id ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:text-fg'}`}>{a.rotulo}</button>
        ))}
      </div>

      {atual === 'pagamentos' && (
        cobrancas === null ? <Vazio>Carregando…</Vazio>
          : pagas.length === 0 ? <Vazio>Nenhum pagamento registrado para este serviço.</Vazio>
            : (
              <ul className="divide-y divide-line text-sm">
                {pagas.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span><span className="font-medium text-fg">Pago em {c.pagoEm ? dia(c.pagoEm) : '—'}</span><span className="ml-2 text-fg-muted">referente ao vencimento de {formatarData(c.vencimento)}</span></span>
                    <span className="font-semibold text-success">{formatarReais(c.valorCentavos)}</span>
                  </li>
                ))}
              </ul>
            )
      )}

      {atual === 'pendentes' && (
        cobrancas === null ? <Vazio>Carregando…</Vazio>
          : pendentes.length === 0 ? <Vazio>Nenhuma cobrança pendente. A próxima nasce na data do primeiro aviso.</Vazio>
            : (
              <ul className="divide-y divide-line text-sm">
                {pendentes.map((c) => { const [rotulo, tom] = ESTADOS[c.estado]; return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span><span className="font-medium text-fg">Vence em {formatarData(c.vencimento)}</span><span className="ml-2 text-fg-muted">{formatarReais(c.valorCentavos)}</span></span>
                    <Selo tom={tom}>{rotulo}</Selo>
                  </li>
                ); })}
              </ul>
            )
      )}

      {atual === 'renovacoes' && (
        historico === null ? <Vazio>Carregando…</Vazio>
          : renovacoes.length === 0 ? <Vazio>Este serviço ainda não foi renovado.</Vazio>
            : (
              <ol className="space-y-3">
                {renovacoes.map((h) => (
                  <li key={h.id} className="rounded-xl border border-line px-4 py-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium text-fg">Renovado em {quando(h.em)}</span></div>
                    <p className="mt-0.5 text-fg-muted">Vencimento {dataOuTraco(h.antes)} → próximo vencimento {dataOuTraco(h.depois)}{h.motivo ? ` · ${h.motivo}` : ''}</p>
                  </li>
                ))}
              </ol>
            )
      )}

      {atual === 'historico' && (
        erro ? <p className="text-sm text-danger" role="alert">{erro}</p>
          : historico === null ? <Vazio>Carregando…</Vazio>
            : historico.length === 0 ? <Vazio>Sem registros: este serviço acompanha o cadastro do cliente.</Vazio>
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

      {atual === 'cobrancas' && (
        cobrancas === null ? <Vazio>Carregando…</Vazio>
          : cobrancas.length === 0 ? <Vazio>Nenhuma cobrança gerada ainda. Ela nasce na data do primeiro aviso.</Vazio>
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
