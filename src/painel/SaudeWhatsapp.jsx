import { useCallback, useEffect, useState } from 'react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Cartao } from '../ui/blocos.jsx';
import { useToast } from '../ui/toast.js';

// Saúde do WhatsApp (T36): só números. Se a fila foi pausada pelo disjuntor (muitas falhas), avisa e deixa o admin retomar.
const pct = (n) => `${(n * 100).toFixed(n > 0 && n < 0.1 ? 1 : 0).replace('.', ',')}%`;
const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };

function Numero({ rotulo, valor, tom = '' }) {
  return <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">{rotulo}</dt><dd className={`mt-1 text-xl font-semibold ${tom || 'text-fg'}`}>{valor}</dd></div>;
}

export default function SaudeWhatsapp({ aoMudar }) {
  const avisar = useToast();
  const [s, setS] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const carregar = useCallback(async () => { const r = await chamarApi('/api/whatsapp/saude'); if (r.ok) setS(r.dados); }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); const t = setInterval(carregar, 30_000); return () => clearInterval(t); }, [carregar]);

  const retomar = async () => {
    setOcupado(true);
    const r = await chamarApi('/api/whatsapp/saude/retomar', { metodo: 'POST', corpo: {} });
    setOcupado(false);
    if (r.ok) { avisar('Envios retomados.', 'sucesso'); await carregar(); aoMudar?.(); } else avisar(r.dados?.erro || 'Não foi possível retomar.', 'erro');
  };

  if (!s) return null;
  const d = s.ultimas24h;
  return (
    <Cartao titulo="Saúde do envio" descricao="Últimas 24 horas. O sistema pausa sozinho se muitas mensagens falharem, para proteger o seu número.">
      <div className="space-y-4">
        {s.pausa && (
          <Aviso tom="erro">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span><strong>Envios pausados</strong> desde {quando(s.pausa.em)}: {pct(s.pausa.taxaFalha ?? 0)} das mensagens falharam. Nada é enviado, nem manualmente. Confira a conexão do número e retome quando estiver resolvido.</span>
              <Botao carregando={ocupado} onClick={retomar}>Retomar envios</Botao>
            </div>
          </Aviso>
        )}
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
          <Numero rotulo="Enviadas" valor={d.enviadas} />
          <Numero rotulo="Entregues" valor={d.entregues} />
          <Numero rotulo="Lidas" valor={d.lidas} />
          <Numero rotulo="Falhas" valor={d.falhas} tom={d.falhas > 0 ? 'text-danger' : ''} />
          <Numero rotulo="Taxa de falha" valor={pct(d.taxaFalha)} tom={d.taxaFalha > s.disjuntor.limiteFalha ? 'text-danger' : ''} />
          <Numero rotulo="Bloqueadas" valor={d.bloqueadas} />
          <Numero rotulo="Pediram para sair" valor={s.optOuts} />
        </dl>
        <ul className="space-y-1 text-sm text-fg-muted">
          {s.rampa && <li>Número novo: limite de <strong className="text-fg">{s.rampa.limiteDiario}</strong> mensagens por dia (já usou {s.rampa.usadoNas24h}). O limite sobe 30% ao dia se a taxa de falha ficar baixa.</li>}
          <li>Ritmo: no máximo {s.ritmo.capacidade} mensagens de uma vez e depois uma a cada {s.ritmo.intervaloFichaSegundos.min} a {s.ritmo.intervaloFichaSegundos.max} segundos.</li>
          <li>Quem responder PARAR ou SAIR deixa de receber, para sempre.</li>
        </ul>
      </div>
    </Cartao>
  );
}
