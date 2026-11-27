import { useCallback, useEffect, useState } from 'react';
import { Play, Radar } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { Aviso, Botao, Cartao, Selo } from '../ui/blocos.jsx';
import { useToast } from '../ui/toast.js';

const MOTIVOS = {
  BLOQUEADO_PLATAFORMA: 'O WhatsApp desta conta foi bloqueado pela plataforma.',
  PAUSA_GLOBAL: 'Os envios estão pausados pela plataforma no momento.',
  ASSINATURA_INATIVA: 'A assinatura da conta não está ativa.',
  DESLIGADO: 'O envio está desligado.', DESCONECTADO: 'O WhatsApp não está conectado.', SEM_CIENCIA: 'Falta registrar a ciência do aviso de risco.',
  PROVEDOR_INDISPONIVEL: 'O provedor de WhatsApp não está disponível.', FORA_DA_JANELA: 'Fora do horário de envio.', OPT_OUT: 'Cliente pediu para não receber',
  SEM_NOTIFICACOES: 'Cliente com notificações desligadas', SEM_WHATSAPP: 'Cliente sem WhatsApp cadastrado', SEM_EMPRESA: 'Falta o nome da empresa em Configurações',
  LIMITE_EXECUCAO: 'Limite de envios por passada (o resto sai na próxima)',
  PAUSADO: 'Envios pausados por muitas falhas (veja a saúde do envio)', RITMO: 'Ritmo de envio (o resto sai nos próximos minutos)', RAMPA: 'Limite diário do número novo (continua amanhã)',
  LIMITE_DESTINATARIO: 'Cliente já recebeu um aviso hoje (o próximo sai amanhã)', BACKOFF: 'Aguardando para tentar de novo depois de uma falha',
};
const quando = (s) => (s === null ? '' : s < 60 ? 'agora há pouco' : `há ${Math.round(s / 60)} min`);

// Régua de cobrança: indicador de que o worker está vivo, "Simular" (não envia nada) e "Executar agora" (envia, com as mesmas guardas).
export default function Automacao({ aoExecutar }) {
  const avisar = useToast();
  const [st, setSt] = useState(null);
  const [res, setRes] = useState(null); // { modo: 'simulacao' | 'execucao', ...relatório }
  const [ocupado, setOcupado] = useState(null);

  const carregar = useCallback(async () => {
    const { ok, dados } = await chamarApi('/api/automacao');
    if (ok) setSt(dados);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial e atualização periódica
  useEffect(() => { carregar(); const t = setInterval(carregar, 30_000); return () => clearInterval(t); }, [carregar]);

  const rodar = async (modo) => {
    setOcupado(modo);
    const { ok, dados } = await chamarApi(`/api/automacao/${modo === 'simulacao' ? 'simular' : 'executar'}`, { metodo: 'POST', corpo: {} });
    setOcupado(null);
    if (!ok) return avisar(dados?.erro || 'Não foi possível rodar a régua.', 'erro');
    setRes({ modo, ...dados });
    if (modo === 'execucao') { avisar(dados.enviadas.length ? `${dados.enviadas.length} mensagem(ns) enviada(s).` : 'Nada a enviar agora.', 'sucesso'); aoExecutar?.(); }
    return carregar();
  };

  if (!st) return null;
  const bloqueadas = res ? Object.entries(res.bloqueadas ?? {}) : [];
  return (
    <Cartao titulo="Automação da régua" descricao="Cria as cobranças e envia os avisos no momento certo, uma mensagem por etapa, entre 8h e 20h.">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 text-sm">
            <p className="flex items-center gap-2">
              <Selo tom={st.ativa ? 'sucesso' : 'alerta'}>{st.ativa ? 'Automação ativa' : 'Automação parada'}</Selo>
              {st.ultimaVerificacao && <span className="text-fg-muted">última verificação {quando(st.segundosDesdeVerificacao)}</span>}
            </p>
            <p className="text-xs text-fg-subtle">Últimas 24 h: {st.ultimas24h.enviadas} enviada(s), {st.ultimas24h.falhas} falha(s).</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Botao variante="neutro" carregando={ocupado === 'simulacao'} disabled={ocupado !== null} onClick={() => rodar('simulacao')}><Radar className="h-4 w-4" aria-hidden="true" />Simular régua agora</Botao>
            <Botao carregando={ocupado === 'execucao'} disabled={ocupado !== null} onClick={() => rodar('execucao')}><Play className="h-4 w-4" aria-hidden="true" />Executar agora</Botao>
          </div>
        </div>
        {!st.ativa && <Aviso tom="alerta">O processo em segundo plano (worker) não está respondendo{st.ultimoErro ? `: ${st.ultimoErro}` : ''}. Você pode rodar a régua manualmente aqui; para ela rodar sozinha, inicie o worker (npm run dev:tudo reinicia sozinho se cair).</Aviso>}

        {res && (
          <div className="space-y-3 rounded-xl border border-line p-4 text-sm" aria-live="polite">
            <p className="font-medium text-fg">{res.modo === 'simulacao' ? 'Simulação (nada foi enviado nem alterado)' : 'Resultado da execução'}</p>
            {res.bloqueioGeral && <Aviso tom="alerta">{MOTIVOS[res.bloqueioGeral]}{res.modo === 'simulacao' ? ' Nada seria enviado agora.' : ''}</Aviso>}
            {res.modo === 'simulacao' && res.cobrancasACriar?.length > 0 && (
              <div><p className="text-fg-muted">Cobranças que seriam criadas ({res.cobrancasACriar.length}):</p><ul className="mt-1 list-disc pl-5 text-fg">{res.cobrancasACriar.map((c) => <li key={c.contratacaoId}>{c.servico} · vence em {formatarData(c.vencimento)}</li>)}</ul></div>
            )}
            {res.modo === 'execucao' && <p className="text-fg-muted">{res.geradas} cobrança(s) criada(s) · {res.ativadas} serviço(s) ativado(s) · {res.sincronizadas.canceladas + res.sincronizadas.reapontadas + res.sincronizadas.substituidas} ajustada(s).</p>}
            {(res.modo === 'simulacao' ? res.planejadas : res.enviadas).length > 0 ? (
              <div>
                <p className="text-fg-muted">{res.modo === 'simulacao' ? 'Mensagens que seriam enviadas' : 'Mensagens enviadas'}:</p>
                <ul className="mt-1 divide-y divide-line">{(res.modo === 'simulacao' ? res.planejadas : res.enviadas).map((m) => <li key={`${m.cobrancaId}-${m.finalidade}`} className="py-1.5 text-fg">{m.clienteNome} · {m.servico} · <span className="text-fg-muted">{m.rotulo}</span></li>)}</ul>
              </div>
            ) : <p className="text-fg-muted">Nenhuma mensagem {res.modo === 'simulacao' ? 'a enviar' : 'enviada'} agora.</p>}
            {bloqueadas.length > 0 && <ul className="list-disc pl-5 text-fg-muted">{bloqueadas.map(([m, n]) => <li key={m}>{n} não enviada(s): {MOTIVOS[m] ?? m}</li>)}</ul>}
            {res.falhas > 0 && <Aviso tom="erro">{res.falhas} mensagem(ns) falharam no provedor e serão tentadas de novo.</Aviso>}
          </div>
        )}
      </div>
    </Cartao>
  );
}
