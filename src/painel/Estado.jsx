import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, CreditCard, Database, MessageCircle, Send } from 'lucide-react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Cartao, CartaoNumero, Pagina, Selo } from '../ui/blocos.jsx';
import { irPara } from '../ui/roteador.js';

const ATUALIZAR_MS = 30_000;
const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const tempo = (s) => (s === null ? 'nunca' : s < 90 ? `há ${s} s` : s < 5400 ? `há ${Math.round(s / 60)} min` : `há ${Math.round(s / 3600)} h`);

function Linha({ rotulo, ok, texto }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 text-sm">
      <span className="text-fg-muted">{rotulo}</span>
      <span className="flex items-center gap-2 text-right text-fg">{texto}<Selo tom={ok ? 'sucesso' : 'alerta'}>{ok ? 'OK' : 'Atenção'}</Selo></span>
    </div>
  );
}

// O7: estado REAL do sistema da empresa e o que falta configurar. Atualiza sozinho a cada 30 s.
export default function Estado() {
  const [e, setE] = useState(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(async () => {
    const r = await chamarApi('/api/estado');
    if (r.ok) { setE(r.dados); setErro(''); } else setErro(r.dados?.erro || 'Não foi possível carregar o estado do sistema.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { const t = setInterval(carregar, ATUALIZAR_MS); return () => clearInterval(t); }, [carregar]);

  if (erro) return <Pagina titulo="Estado do sistema"><Aviso tom="erro">{erro}</Aviso></Pagina>;
  if (!e) return <Pagina titulo="Estado do sistema"><p className="text-sm text-fg-muted" role="status">Carregando…</p></Pagina>;
  const w = e.whatsapp;
  const erros = e.pendencias.filter((p) => p.nivel === 'erro').length;

  return (
    <Pagina titulo="Estado do sistema" descricao={`Situação real, lida agora (${quando(e.verificadoEm)}). Atualiza sozinho a cada 30 segundos.`} acoes={<Botao variante="neutro" onClick={carregar}>Atualizar</Botao>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <CartaoNumero rotulo="Pendências" valor={e.pendencias.length} Icone={e.pendencias.length ? AlertTriangle : CheckCircle2} tom={erros ? 'perigo' : e.pendencias.length ? 'alerta' : 'sucesso'} detalhe={erros ? `${erros} ${erros === 1 ? 'impede' : 'impedem'} envios ou cobranças` : e.pendencias.length ? 'Só avisos' : 'Tudo certo'} />
        <CartaoNumero rotulo="Enviadas (24 h)" valor={e.mensagens.enviadas24h} Icone={Send} tom="primario" />
        <CartaoNumero rotulo="Falhas (24 h)" valor={e.mensagens.falhas24h} Icone={AlertTriangle} tom={e.mensagens.falhas24h ? 'perigo' : 'neutro'} detalhe={`${e.mensagens.bloqueadas24h} não enviadas por bloqueio`} />
        <CartaoNumero rotulo="Agendadas" valor={e.mensagens.agendadas} Icone={Activity} tom="neutro" detalhe={e.mensagens.pendentes ? `${e.mensagens.pendentes} saindo agora` : undefined} />
      </div>

      <Cartao titulo="O que precisa de atenção" descricao="Cada item mostra onde resolver.">
        {e.pendencias.length === 0 ? <Aviso tom="sucesso">Nenhuma pendência: o sistema está pronto para cobrar e avisar sozinho.</Aviso> : (
          <ul className="divide-y divide-line">
            {e.pendencias.map((p) => (
              <li key={p.codigo} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span className="flex items-start gap-2"><AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${p.nivel === 'erro' ? 'text-danger' : 'text-warn'}`} aria-hidden="true" />{p.texto}</span>
                {p.onde && <Botao variante="neutro" onClick={() => irPara(p.onde)}>Resolver</Botao>}
              </li>
            ))}
          </ul>
        )}
      </Cartao>

      <div className="grid gap-4 lg:grid-cols-2">
        <Cartao titulo="Serviços">
          <div className="divide-y divide-line">
            <Linha rotulo={<span className="flex items-center gap-2"><Database className="h-4 w-4" aria-hidden="true" />Banco de dados</span>} ok={e.banco.ok} texto={e.banco.ok ? 'Respondendo' : 'Sem resposta'} />
            <Linha rotulo={<span className="flex items-center gap-2"><Activity className="h-4 w-4" aria-hidden="true" />Automação</span>} ok={e.automacao.ativa} texto={e.automacao.ativa ? `Ativa · último sinal ${tempo(e.automacao.segundosDesdeVerificacao)}` : `Parada · último sinal ${tempo(e.automacao.segundosDesdeVerificacao)}`} />
            <Linha rotulo={<span className="flex items-center gap-2"><MessageCircle className="h-4 w-4" aria-hidden="true" />WhatsApp</span>} ok={w.configurado && w.conectado && w.ligado && !w.bloqueio?.contaBloqueada && !w.filaPausada}
              texto={!w.configurado ? 'Não configurado' : w.bloqueio?.contaBloqueada ? 'Bloqueado pela plataforma' : !w.conectado ? 'Desconectado' : w.filaPausada ? 'Fila pausada' : w.ligado ? 'Conectado e ligado' : 'Conectado, envios desligados'} />
            <Linha rotulo={<span className="flex items-center gap-2"><CreditCard className="h-4 w-4" aria-hidden="true" />Pagamento</span>} ok={e.pagamento.pronto} texto={`${e.pagamento.metodo === 'AUTOMATICO' ? 'Automático' : 'Manual (chave Pix)'} · ${e.pagamento.pronto ? 'pronto' : 'não pronto'}`} />
          </div>
          {e.automacao.ultimoErro && <Aviso tom="alerta">Último erro da automação ({quando(e.automacao.erroEm)}): {e.automacao.ultimoErro}</Aviso>}
        </Cartao>
        <Cartao titulo="WhatsApp em detalhe">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-fg-muted">Método</dt><dd className="text-fg">{w.provedor ?? '—'}</dd></div>
            <div><dt className="text-fg-muted">Conexão</dt><dd className="text-fg">{w.conectado ? 'Conectado' : w.quedaEm ? `Caiu em ${quando(w.quedaEm)}` : 'Desconectado'}</dd></div>
            <div><dt className="text-fg-muted">Envios</dt><dd className="text-fg">{w.ligado ? 'Ligados' : 'Desligados'}</dd></div>
            <div><dt className="text-fg-muted">Plataforma</dt><dd className="text-fg">{w.bloqueio?.contaBloqueada ? 'Conta bloqueada' : w.bloqueio?.pausaGlobal ? 'Envios pausados' : 'Sem bloqueio'}</dd></div>
          </dl>
        </Cartao>
      </div>
    </Pagina>
  );
}
