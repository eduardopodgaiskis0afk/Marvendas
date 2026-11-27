import { useCallback, useEffect, useRef, useState } from 'react';
import { chamarApi } from '../api.js';
import { Aviso, Botao } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { avisarNotificacoes } from './notificacoes-evento.js';

const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';

// Enviar mensagem a UM cliente (e serviço): a mensagem já vem escolhida e preenchida; o texto é editável, mas precisa citar a empresa.
// O destino é sempre o WhatsApp do cadastro (nunca digitado aqui). O servidor confere tudo de novo no instante do envio.
export default function EnviarMensagem({ cliente, contratacaoId = null, aoFechar, aoEnviado }) {
  const avisar = useToast();
  const [finalidades, setFinalidades] = useState([]);
  const [p, setP] = useState(null);
  const [erroCarga, setErroCarga] = useState('');
  const [finalidade, setFinalidade] = useState('');
  const [texto, setTexto] = useState('');
  const [comImagem, setComImagem] = useState(false);
  const [confirmo, setConfirmo] = useState(false);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [modo, setModo] = useState('agora'); // O6: 'agora' | 'agendar'
  const [quandoLocal, setQuandoLocal] = useState(''); // valor do campo data e hora (horário deste aparelho)
  const fechar = useCallback(() => aoFechar(), [aoFechar]);
  const sequencia = useRef(0);

  const carregar = useCallback(async (fin) => {
    const minha = ++sequencia.current;
    const { ok, dados } = await chamarApi(`/api/clientes/${cliente.id}/mensagens/previa`, { metodo: 'POST', corpo: { ...(fin && { finalidade: fin }), ...(contratacaoId !== null && { contratacaoId }) } });
    if (minha !== sequencia.current) return;
    if (!ok) { setErroCarga(dados?.erro || 'Não foi possível preparar a mensagem.'); return; }
    setP(dados); setFinalidade(dados.finalidade); setTexto(dados.texto); setComImagem(dados.comImagem); setConfirmo(false); setErro(''); setErroCarga('');
  }, [cliente.id, contratacaoId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial da mensagem
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { chamarApi('/api/templates').then(({ ok, dados }) => { if (ok) setFinalidades(dados.padroes); }); }, []);

  const enviar = async (e) => {
    e.preventDefault();
    if (enviando || !p) return;
    setEnviando(true);
    setErro('');
    const corpo = { finalidade, texto, comImagem: comImagem && p.imagemDisponivel, ...(p.contratacaoId !== null && { contratacaoId: p.contratacaoId }), ...(confirmo && { confirmarSemNotificacao: true }) };
    if (modo === 'agendar') {
      const instante = new Date(quandoLocal);
      if (Number.isNaN(instante.getTime())) { setEnviando(false); return setErro('Escolha a data e a hora do envio.'); }
      const r = await chamarApi(`/api/clientes/${cliente.id}/mensagens/agendar`, { metodo: 'POST', corpo: { ...corpo, agendarPara: instante.toISOString() } });
      setEnviando(false);
      if (!r.ok) return setErro(r.dados?.erro || 'Não foi possível agendar.');
      avisar(`Envio agendado para ${new Date(r.dados.agendadaPara).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}. Acompanhe em Mensagens.`, 'sucesso');
      return aoEnviado?.(r.dados);
    }
    const { ok, dados } = await chamarApi(`/api/clientes/${cliente.id}/mensagens`, { metodo: 'POST', corpo });
    setEnviando(false);
    if (!ok) return setErro(dados?.erro || 'Não foi possível enviar.');
    avisar(dados.imagemIndisponivel ? 'Mensagem enviada só com texto (o plano não tem imagem).' : 'Mensagem enviada.', 'sucesso');
    avisarNotificacoes();
    return aoEnviado?.(dados);
  };

  const limite = comImagem && p?.imagemDisponivel ? 1024 : 4096;
  const precisaConfirmar = p && !p.notificacoes;
  // agendado: o que depende do WhatsApp (ligado, conectado...) é conferido na hora do envio; aqui só o que é do conteúdo
  const bloqueado = !p || (modo === 'agora' && p.bloqueios.length > 0) || (modo === 'agendar' && !quandoLocal) || (precisaConfirmar && !confirmo);

  return (
    <Modal
      titulo={`Enviar mensagem para ${cliente.nome}`} descricao="Confira o texto antes de enviar. Ele sai para o WhatsApp do cadastro do cliente." aoFechar={fechar} largura="max-w-2xl"
      rodape={<><Botao variante="neutro" onClick={fechar}>Cancelar</Botao><Botao type="submit" form="form-mensagem" carregando={enviando} disabled={bloqueado}>{modo === 'agendar' ? 'Agendar envio' : 'Enviar mensagem'}</Botao></>}
    >
      {erroCarga ? <Aviso tom="erro">{erroCarga}</Aviso> : !p ? <p className="text-sm text-fg-muted" role="status">Preparando a mensagem…</p> : (
        <form id="form-mensagem" onSubmit={enviar} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="msg-fin" className="mb-1.5 block text-sm font-medium text-fg">Mensagem</label>
              <select id="msg-fin" value={finalidade} onChange={(ev) => { setFinalidade(ev.target.value); carregar(ev.target.value); }} className={CLASSE}>
                {(finalidades.length ? finalidades : [{ finalidade, rotulo: p.rotuloFinalidade }]).map((f) => <option key={f.finalidade} value={f.finalidade}>{f.rotulo}</option>)}
              </select>
              <p className="mt-1 text-xs text-fg-subtle">Modelo usado: {p.origem === 'PLANO' ? 'do plano' : p.origem === 'CONTA' ? 'da empresa' : 'padrão do sistema'}.</p>
            </div>
            <div className="text-sm">
              <p className="mb-1.5 font-medium text-fg">Para</p>
              <p className="text-fg-muted">{cliente.nome} · {p.destino ?? 'sem WhatsApp'}</p>
              {p.servico && <p className="text-xs text-fg-subtle">Serviço: {p.servico}</p>}
            </div>
          </div>

          <div>
            <label htmlFor="msg-texto" className="mb-1.5 block text-sm font-medium text-fg">Texto</label>
            <textarea id="msg-texto" rows={7} value={texto} onChange={(ev) => setTexto(ev.target.value)} className={CLASSE} data-foco-inicial />
            <p className={`mt-1 text-xs ${texto.length > limite ? 'text-danger' : 'text-fg-subtle'}`}>{texto.length} de {limite} caracteres. O texto precisa citar o nome da empresa.</p>
          </div>

          {p.imagemDisponivel && (
            <label className="flex items-center gap-3 text-sm text-fg">
              <input type="checkbox" checked={comImagem} onChange={(ev) => setComImagem(ev.target.checked)} className="h-4 w-4 accent-[rgb(var(--primary))]" />
              <img src={`/api/produtos/${p.produtoId}/imagem`} alt="Imagem do plano" className="h-12 w-12 rounded-lg border border-line object-cover" />
              Enviar com a imagem do plano (o texto vira a legenda)
            </label>
          )}

          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-sm font-medium text-fg">Quando</legend>
            <div className="flex flex-wrap gap-4 text-sm text-fg">
              <label className="flex items-center gap-2"><input type="radio" name="msg-modo" checked={modo === 'agora'} onChange={() => setModo('agora')} className="h-4 w-4 accent-[rgb(var(--primary))]" />Enviar agora</label>
              <label className="flex items-center gap-2"><input type="radio" name="msg-modo" checked={modo === 'agendar'} onChange={() => setModo('agendar')} className="h-4 w-4 accent-[rgb(var(--primary))]" />Agendar</label>
            </div>
            {modo === 'agendar' && (
              <div>
                <label htmlFor="msg-quando" className="sr-only">Data e hora do envio</label>
                <input id="msg-quando" type="datetime-local" value={quandoLocal} onChange={(ev) => setQuandoLocal(ev.target.value)} className={`${CLASSE} max-w-xs`} />
                <p className="mt-1 text-xs text-fg-subtle">Entre 8h e 20h (horário da empresa), de 5 minutos a 60 dias à frente. Na hora, o sistema confere de novo se o WhatsApp está ligado e conectado.</p>
              </div>
            )}
          </fieldset>

          {p.bloqueios.map((b) => <Aviso key={b.codigo} tom={modo === 'agendar' ? 'alerta' : 'erro'}>{b.erro}{modo === 'agendar' ? ' (se continuar assim na hora marcada, o envio não sai)' : ''}</Aviso>)}
          {p.avisos.map((a) => <Aviso key={a.codigo} tom="alerta">{a.erro}</Aviso>)}
          {precisaConfirmar && p.bloqueios.length === 0 && (
            <label className="flex items-start gap-2 text-sm text-fg"><input type="checkbox" checked={confirmo} onChange={(ev) => setConfirmo(ev.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />Confirmo que quero enviar mesmo com as notificações deste cliente desligadas.</label>
          )}
          {erro && <Aviso tom="erro">{erro}</Aviso>}
        </form>
      )}
    </Modal>
  );
}
