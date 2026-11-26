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
    const { ok, dados } = await chamarApi(`/api/clientes/${cliente.id}/mensagens`, {
      metodo: 'POST',
      corpo: { finalidade, texto, comImagem: comImagem && p.imagemDisponivel, ...(p.contratacaoId !== null && { contratacaoId: p.contratacaoId }), ...(confirmo && { confirmarSemNotificacao: true }) },
    });
    setEnviando(false);
    if (!ok) return setErro(dados?.erro || 'Não foi possível enviar.');
    avisar(dados.imagemIndisponivel ? 'Mensagem enviada só com texto (o plano não tem imagem).' : 'Mensagem enviada.', 'sucesso');
    avisarNotificacoes();
    return aoEnviado?.(dados);
  };

  const limite = comImagem && p?.imagemDisponivel ? 1024 : 4096;
  const precisaConfirmar = p && !p.notificacoes;
  const bloqueado = !p || p.bloqueios.length > 0 || (precisaConfirmar && !confirmo);

  return (
    <Modal
      titulo={`Enviar mensagem para ${cliente.nome}`} descricao="Confira o texto antes de enviar. Ele sai para o WhatsApp do cadastro do cliente." aoFechar={fechar} largura="max-w-2xl"
      rodape={<><Botao variante="neutro" onClick={fechar}>Cancelar</Botao><Botao type="submit" form="form-mensagem" carregando={enviando} disabled={bloqueado}>Enviar mensagem</Botao></>}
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

          {p.bloqueios.map((b) => <Aviso key={b.codigo} tom="erro">{b.erro}</Aviso>)}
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
