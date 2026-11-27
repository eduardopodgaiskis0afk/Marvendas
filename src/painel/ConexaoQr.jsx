import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, QrCode, ShieldAlert } from 'lucide-react';
import { chamarApi } from '../api.js';
import Modal from '../ui/Modal.jsx';
import { Aviso, Botao } from '../ui/blocos.jsx';
import { useToast } from '../ui/toast.js';
import { ETAPAS_QR, MENSAGEM_QUEDA, TEXTO_CONFIRMACAO, TITULO_AVISO, estadoDaConexaoQr, tipoDeErro } from './tutorial-qr.js';

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
const INTERVALO_MS = 4000;
const TENTATIVAS_QR = 5;
const ESPERA_QR_MS = 2000;

// Conexão por QR Code (W6): 1) aviso de risco OBRIGATÓRIO (só segue com a confirmação marcada); 2) tutorial de 7 etapas.
// O QR vem sempre do provedor de verdade e só existe na memória desta janela; o estado mostrado é o estado real.
export default function ConexaoQr({ e, aoMudar, aoFechar, inicio = 0 }) {
  const avisar = useToast();
  const vigente = e.risco?.cienciaVigente === true;
  const [fase, setFase] = useState('aviso');
  const [confirmado, setConfirmado] = useState(vigente);
  const [i, setI] = useState(inicio);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState(null); // { tipo: 'falha' | 'provedor', mensagem }
  const [qr, setQr] = useState(null);
  const [expirou, setExpirou] = useState(false);
  const [segundos, setSegundos] = useState(0);
  const [teste, setTeste] = useState(null);
  const conectado = e.estado === 'CONECTADO';
  const aoMudarRef = useRef(aoMudar);
  useEffect(() => { aoMudarRef.current = aoMudar; });

  const registrarErro = (r) => setErro({ tipo: tipoDeErro(r.status, r.dados?.codigo), mensagem: r.dados?.erro || 'Não foi possível concluir.' });

  const continuar = async () => {
    setOcupado(true); setErro(null);
    if (!vigente) {
      const r = await chamarApi('/api/whatsapp/ciencia', { metodo: 'POST', corpo: { versao: e.risco.versao, hash: e.risco.hash } });
      if (!r.ok) { setOcupado(false); setErro({ tipo: 'falha', mensagem: r.dados?.erro || 'Não foi possível registrar a ciência.' }); return; }
      await aoMudar();
    }
    setOcupado(false);
    setFase('tutorial');
  };

  // O servidor pode responder { aguardando } (a Evolution ainda está gerando o QR): tenta de novo algumas vezes, sem inventar nada;
  // ou { conectado } (o número já estava conectado): só confere o estado real.
  const gerarQr = async () => {
    setOcupado(true); setErro(null); setExpirou(false);
    let r = await chamarApi('/api/whatsapp/parear', { metodo: 'POST', corpo: {} });
    for (let n = 0; n < TENTATIVAS_QR && r.ok && r.dados?.aguardando; n += 1) {
      await new Promise((ok) => { setTimeout(ok, ESPERA_QR_MS); });
      r = await chamarApi('/api/whatsapp/parear', { metodo: 'POST', corpo: {} });
    }
    setOcupado(false);
    if (!r.ok) { registrarErro(r); return; }
    if (r.dados?.conectado) { await verificar(); return; }
    if (!r.dados?.qr) { setErro({ tipo: 'provedor', mensagem: 'O servidor de WhatsApp ainda não gerou o QR Code. Tente gerar de novo em instantes.' }); return; }
    setQr(r.dados);
    setI(3);
  };

  // contagem regressiva do QR
  useEffect(() => {
    if (!qr) return undefined;
    const atualizar = () => {
      const s = Math.max(0, Math.round((new Date(qr.expiraEm).getTime() - Date.now()) / 1000));
      setSegundos(s);
      if (s === 0) { setQr(null); setExpirou(true); }
    };
    atualizar();
    const t = setInterval(atualizar, 1000);
    return () => clearInterval(t);
  }, [qr]);

  // enquanto há QR e não conectou: pergunta ao provedor o estado real (e para no primeiro erro, sem insistir)
  const verificar = useCallback(async () => {
    const r = await chamarApi('/api/whatsapp/atualizar', { metodo: 'POST', corpo: {} });
    if (!r.ok) { setErro({ tipo: tipoDeErro(r.status, r.dados?.codigo), mensagem: r.dados?.erro || 'Não foi possível consultar o provedor.' }); return false; }
    setErro(null);
    if (r.dados.estado === 'CONECTADO') { setQr(null); setI(4); await aoMudarRef.current(); return true; }
    return false;
  }, []);
  useEffect(() => {
    if (!qr || conectado || erro) return undefined;
    const t = setInterval(verificar, INTERVALO_MS);
    return () => clearInterval(t);
  }, [qr, conectado, erro, verificar]);

  const verificarAgora = async () => { setOcupado(true); await verificar(); setOcupado(false); };
  const ligar = async () => {
    setOcupado(true);
    const r = await chamarApi('/api/whatsapp/interruptor', { metodo: 'PUT', corpo: { ligado: true } });
    setOcupado(false);
    if (r.ok) { avisar('Envios ligados.', 'sucesso'); await aoMudar(); } else avisar(r.dados?.erro || 'Não foi possível ligar.', 'erro');
  };
  const testar = async () => {
    setOcupado(true); setTeste(null);
    const r = await chamarApi('/api/whatsapp/teste', { metodo: 'POST', corpo: {} });
    setOcupado(false);
    setTeste(r.ok ? r.dados : { ok: false, mensagem: r.dados?.erro || 'Não foi possível enviar o teste.' });
  };

  if (fase === 'aviso') {
    return (
      <Modal
        titulo={TITULO_AVISO} aoFechar={aoFechar} largura="max-w-2xl"
        rodape={(
          <>
            <Botao variante="neutro" onClick={aoFechar}>Voltar</Botao>
            <Botao disabled={!confirmado} carregando={ocupado} onClick={continuar}>Continuar e conectar</Botao>
          </>
        )}
      >
        <div className="space-y-4">
          <div className="flex gap-3 rounded-xl border border-warn/40 bg-warn-soft p-4 text-sm text-fg">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden="true" />
            <div className="space-y-2">{e.risco.texto.split('\n\n').map((p) => <p key={p}>{p}</p>)}</div>
          </div>
          <p className="text-xs text-fg-muted">Detalhes sobre dados, riscos e desconexão: <a href="/aviso-whatsapp.html" target="_blank" rel="noopener noreferrer" className="font-medium text-primary-text underline underline-offset-2">aviso completo sobre a integração com o WhatsApp</a>.</p>
          {vigente && <p className="text-xs text-fg-muted">Você já confirmou este aviso em {quando(e.risco.cienciaEm)}. Se quiser, marque de novo para seguir.</p>}
          <label className="flex items-start gap-2 text-sm text-fg">
            <input type="checkbox" checked={confirmado} onChange={(ev) => setConfirmado(ev.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
            <span>{TEXTO_CONFIRMACAO}</span>
          </label>
          {erro && <Aviso tom="erro">{erro.mensagem}</Aviso>}
        </div>
      </Modal>
    );
  }

  const etapa = ETAPAS_QR[i];
  const estado = estadoDaConexaoQr({ conectado, temQr: qr !== null, qrExpirou: expirou, erro: erro?.tipo ?? null });

  return (
    <Modal
      titulo="Conexão alternativa por QR Code" descricao="Passo a passo, dentro do sistema. Você pode voltar a qualquer etapa." aoFechar={aoFechar} largura="max-w-3xl"
      rodape={(
        <>
          <Botao variante="neutro" onClick={aoFechar}>Fechar</Botao>
          <Botao variante="neutro" disabled={i === 0} onClick={() => setI(i - 1)}>Anterior</Botao>
          <Botao disabled={i === ETAPAS_QR.length - 1} onClick={() => setI(i + 1)}>Próxima etapa</Botao>
        </>
      )}
    >
      <div className="space-y-4">
        <nav aria-label="Etapas do tutorial">
          <ol className="flex flex-wrap gap-1.5">
            {ETAPAS_QR.map((t, n) => {
              const feita = (t.numero === 5 && conectado) || (t.numero === 3 && (qr !== null || conectado));
              return (
                <li key={t.numero}>
                  <button type="button" onClick={() => setI(n)} aria-current={n === i ? 'step' : undefined} title={t.titulo}
                    className={`flex h-8 min-w-8 items-center justify-center rounded-full border px-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${n === i ? 'border-primary bg-primary text-white' : feita ? 'border-success text-success' : 'border-line text-fg-muted'}`}>
                    {feita && n !== i ? <Check className="h-3.5 w-3.5" aria-label={`${t.numero} (concluída)`} /> : t.numero}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <div>
          <p className="text-xs text-fg-subtle">Etapa {etapa.numero} de {ETAPAS_QR.length}</p>
          <h3 className="text-lg font-semibold text-fg">{etapa.titulo}</h3>
        </div>
        <div className="space-y-2 text-sm text-fg-muted">{etapa.paragrafos.map((p) => <p key={p}>{p}</p>)}</div>

        {etapa.acao === 'gerar' && (
          <div className="space-y-2">
            <Botao carregando={ocupado} disabled={conectado} onClick={gerarQr}><QrCode className="h-4 w-4" aria-hidden="true" />Gerar QR Code para conexão</Botao>
            {conectado && <p className="text-xs text-fg-muted">O WhatsApp já está conectado. Para parear de novo, desconecte primeiro.</p>}
          </div>
        )}

        {etapa.acao === 'qr' && (
          qr ? (
            <div className="space-y-3">
              <div className="inline-block rounded-xl border border-line bg-surface-2 p-4">
                <p className="text-xs text-fg-subtle">Leia com o WhatsApp do celular (expira em {segundos}s)</p>
                {qr.imagem ? <img src={qr.qr} alt="QR code para conectar o WhatsApp" className="mt-2 h-56 w-56 max-w-full bg-white p-2" /> : <p className="mt-1 break-all font-mono text-sm text-fg" data-testid="qr">{qr.qr}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Botao carregando={ocupado} onClick={verificarAgora}>Já li o QR Code</Botao>
                <Botao variante="neutro" disabled={ocupado} onClick={gerarQr}>Gerar novo QR Code</Botao>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {expirou && <Aviso tom="alerta">O QR Code expirou. Gere um novo para continuar.</Aviso>}
              {conectado ? <Aviso tom="sucesso">O WhatsApp já está conectado.</Aviso> : <Botao carregando={ocupado} onClick={gerarQr}>Gerar QR Code para conexão</Botao>}
            </div>
          )
        )}

        {etapa.acao === 'estado' && (
          <div className="space-y-3">
            <Aviso tom={estado.tom}><strong>{estado.titulo}.</strong>{conectado && e.numero ? ` Número: ${e.numero}.` : ''}</Aviso>
            {!conectado && <Botao variante="neutro" carregando={ocupado} onClick={verificarAgora}>Verificar conexão agora</Botao>}
          </div>
        )}

        {etapa.acao === 'teste' && (
          <div className="space-y-3">
            {!conectado && <Aviso tom="alerta">Conecte o WhatsApp (etapas 3 a 5) para poder testar.</Aviso>}
            <div className="flex flex-wrap gap-2">
              <Botao variante="neutro" carregando={ocupado} disabled={!conectado || e.ligado} onClick={ligar}>{e.ligado ? 'Envios ligados' : 'Ligar envios'}</Botao>
              <Botao carregando={ocupado} disabled={!conectado || !e.ligado} onClick={testar}>Enviar mensagem de teste</Botao>
            </div>
            {teste && (teste.ok ? <Aviso tom="sucesso">Mensagem de teste enviada para o WhatsApp da empresa. Confira se chegou.</Aviso> : <Aviso tom="erro"><strong>Não enviada.</strong> {teste.mensagem}</Aviso>)}
          </div>
        )}

        {etapa.acao === 'reconectar' && (
          <div className="space-y-3">
            {e.quedaEm
              ? <Aviso tom="alerta"><strong>{MENSAGEM_QUEDA.titulo}</strong> {MENSAGEM_QUEDA.texto}</Aviso>
              : conectado && <Aviso tom="sucesso">O WhatsApp está conectado agora.</Aviso>}
            <Botao carregando={ocupado} disabled={conectado} onClick={gerarQr}>Reconectar WhatsApp</Botao>
            {conectado && <p className="text-xs text-fg-muted">Só é possível reconectar quando o WhatsApp estiver desconectado.</p>}
          </div>
        )}

        {erro && <Aviso tom="erro"><strong>{estado.titulo}.</strong> {erro.mensagem}</Aviso>}
      </div>
    </Modal>
  );
}
