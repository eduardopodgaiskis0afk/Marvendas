import { useCallback, useEffect, useState } from 'react';
import { MessageSquare, OctagonX, QrCode, ShieldAlert, Trash2 } from 'lucide-react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Cartao, Pagina, Selo, Vazio } from '../ui/blocos.jsx';
import { useToast } from '../ui/toast.js';
import Automacao from './Automacao.jsx';
import SaudeWhatsapp from './SaudeWhatsapp.jsx';
import ProvedorWhatsapp from './ProvedorWhatsapp.jsx';
import MetodosWhatsapp from './MetodosWhatsapp.jsx';
import { ehQr } from './whatsapp-metodos.js';
import ConexaoQr from './ConexaoQr.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import { MENSAGEM_QUEDA } from './tutorial-qr.js';

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
const TIPOS = { TESTE: 'Teste', MANUAL: 'Manual', COBRANCA: 'Cobrança', CONFIRMACAO: 'Confirmação' };

// Interruptor liga/desliga de TODOS os envios da empresa. Só liga com o número conectado (e, se o provedor tem risco, com ciência).
function Interruptor({ ligado, desabilitado, aoMudar }) {
  return (
    <button type="button" role="switch" aria-checked={ligado} disabled={desabilitado} onClick={() => aoMudar(!ligado)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:cursor-not-allowed disabled:opacity-50 ${ligado ? 'bg-primary' : 'bg-line-strong'}`}>
      <span className="sr-only">{ligado ? 'Desligar envios' : 'Ligar envios'}</span>
      <span aria-hidden="true" className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${ligado ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

export default function Whatsapp() {
  const avisar = useToast();
  const [e, setE] = useState(null);
  const [erroCarga, setErroCarga] = useState('');
  const [qr, setQr] = useState(null); // { qr, expiraEm } — só na memória da tela
  const [segundos, setSegundos] = useState(0);
  const [li, setLi] = useState(false);
  const [caixa, setCaixa] = useState([]);
  const [ocupado, setOcupado] = useState(false);
  const [pedirEmergencia, setPedirEmergencia] = useState(false);
  const [conexaoQr, setConexaoQr] = useState(null); // { inicio } quando a janela do QR Code está aberta

  const carregar = useCallback(async () => {
    const a = await chamarApi('/api/whatsapp');
    if (a.ok) { setE(a.dados); setErroCarga(''); } else setErroCarga(a.dados?.erro || 'Não foi possível carregar o WhatsApp.');
    // a caixa de simulação só existe no ambiente de testes (provedor simulável); no produto nada é simulado
    if (a.ok && a.dados.provedor.simulavel) { const b = await chamarApi('/api/whatsapp/simulacao'); if (b.ok) setCaixa(b.dados.itens); } else setCaixa([]);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial dos dados da tela
  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    if (!qr) return undefined;
    const atualizar = () => {
      const s = Math.max(0, Math.round((new Date(qr.expiraEm).getTime() - Date.now()) / 1000));
      setSegundos(s);
      if (s === 0) setQr(null);
    };
    atualizar();
    const t = setInterval(atualizar, 1000);
    return () => clearInterval(t);
  }, [qr]);

  const chamar = async (caminho, opcoes, sucesso) => {
    setOcupado(true);
    const r = await chamarApi(caminho, opcoes);
    setOcupado(false);
    if (r.ok) { if (sucesso) avisar(sucesso, 'sucesso'); await carregar(); } else avisar(r.dados?.erro || 'Não foi possível concluir.', 'erro');
    return r;
  };

  if (erroCarga) return <Pagina titulo="WhatsApp"><Aviso tom="erro">{erroCarga}</Aviso></Pagina>;
  if (!e) return <Pagina titulo="WhatsApp"><p className="text-sm text-fg-muted" role="status">Carregando…</p></Pagina>;

  const conectado = e.estado === 'CONECTADO';
  const precisaCiencia = e.risco && !e.risco.cienciaVigente;
  const gerarQr = async () => { const r = await chamar('/api/whatsapp/parear', { metodo: 'POST', corpo: {} }); if (r.ok) setQr(r.dados); };
  const lerQr = async () => { const r = await chamar('/api/whatsapp/parear/simular-leitura', { metodo: 'POST', corpo: { qr: qr.qr } }, 'WhatsApp conectado (simulação).'); if (r.ok) setQr(null); };
  const registrarCiencia = async () => { const r = await chamar('/api/whatsapp/ciencia', { metodo: 'POST', corpo: { versao: e.risco.versao, hash: e.risco.hash } }, 'Ciência registrada.'); if (r.ok) setLi(false); };
  const emergencia = async () => { const r = await chamar('/api/whatsapp/emergencia', { metodo: 'POST', corpo: {} }, 'WhatsApp desligado e desconectado.'); setPedirEmergencia(false); return r; };
  const limpar = () => chamar('/api/whatsapp/simulacao', { metodo: 'DELETE' }, 'Caixa de simulação limpa.');

  return (
    <Pagina titulo="WhatsApp" descricao="Conexão do número da empresa, método de integração e interruptor de envios.">
      {e.provedor.simulavel && <Aviso tom="alerta">Modo de <strong>simulação</strong>: nenhuma mensagem real é enviada. Tudo o que o sistema enviaria aparece na caixa de simulação abaixo.</Aviso>}

      {e.bloqueio?.contaBloqueada && <Aviso tom="erro"><strong>O WhatsApp desta conta foi bloqueado pela plataforma.</strong> Nenhuma mensagem é enviada e não é possível conectar até a liberação. Motivo informado: {e.bloqueio.contaBloqueada.motivo}</Aviso>}
      {!e.bloqueio?.contaBloqueada && e.bloqueio?.pausaGlobal && <Aviso tom="alerta"><strong>Os envios estão pausados pela plataforma.</strong> Seu número continua conectado; as mensagens voltam a sair quando a pausa terminar. Motivo: {e.bloqueio.pausaGlobal.motivo}</Aviso>}

      {e.provedor.id !== 'MOCK' && !conectado && e.quedaEm && (
        <Aviso tom="alerta">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p><strong>{MENSAGEM_QUEDA.titulo}</strong> {MENSAGEM_QUEDA.texto}</p>
            {ehQr(e.provedor.id) && <Botao onClick={() => setConexaoQr({ inicio: 2 })}>Reconectar WhatsApp</Botao>}
          </div>
        </Aviso>
      )}

      <Cartao titulo="Envios" descricao="Chave geral. Desligada, nenhuma mensagem sai, nem as que já estavam na fila.">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 text-sm">
            <p className="flex flex-wrap items-center gap-2"><span className="font-medium text-fg">{e.provedor.rotulo}</span><Selo tom={conectado ? 'sucesso' : 'alerta'}>{conectado ? 'Conectado' : 'Desconectado'}</Selo></p>
            {conectado && e.numero && <p className="text-fg-muted">Número: {e.numero}</p>}
            {!conectado && <p className="text-fg-muted">Conecte o número para poder ligar os envios.</p>}
            {conectado && precisaCiencia && <p className="text-warn">Registre a ciência do aviso de risco (abaixo) para poder ligar.</p>}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-fg">{e.ligado ? 'Ligado' : 'Desligado'}</span>
            <Interruptor ligado={e.ligado} desabilitado={ocupado || (!e.ligado && (!conectado || Boolean(precisaCiencia) || Boolean(e.bloqueio?.contaBloqueada) || Boolean(e.bloqueio?.pausaGlobal)))} aoMudar={(v) => chamar('/api/whatsapp/interruptor', { metodo: 'PUT', corpo: { ligado: v } }, v ? 'Envios ligados.' : 'Envios desligados.')} />
          </div>
        </div>
        {(conectado || e.ligado) && (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <Botao variante="perigo" disabled={ocupado} onClick={() => setPedirEmergencia(true)}><OctagonX className="h-4 w-4" aria-hidden="true" />Desligar e desconectar agora</Botao>
            <span className="text-xs text-fg-muted">Emergência: para todos os envios, cancela a fila e desconecta o número na hora.</span>
          </div>
        )}
      </Cartao>

      {pedirEmergencia && (
        <Confirmar
          titulo="Desligar e desconectar o WhatsApp agora?" rotuloConfirmar="Desligar e desconectar" perigo carregando={ocupado}
          texto="Nenhuma mensagem sai a partir de agora, as que estavam na fila são canceladas e o número é desconectado. Para voltar, conecte de novo (lendo o QR Code) e ligue os envios."
          aoConfirmar={emergencia} aoCancelar={() => setPedirEmergencia(false)}
        />
      )}

      <MetodosWhatsapp e={e} aoMudar={carregar} aoConectarQr={() => setConexaoQr({ inicio: 0 })} />

      <ProvedorWhatsapp e={e} aoMudar={carregar} />

      <SaudeWhatsapp aoMudar={carregar} />

      <Automacao aoExecutar={carregar} />

      {e.provedor.naoConfigurado ? (
        <Cartao titulo="Conexão" descricao="O WhatsApp desta empresa ainda não está configurado.">
          <p className="text-sm text-fg-muted">Escolha um método em <strong>Como conectar o WhatsApp</strong>, acima, e siga o passo a passo. Até lá, nenhuma mensagem é enviada.</p>
        </Cartao>
      ) : ehQr(e.provedor.id) ? (
        <Cartao titulo="Conexão" descricao={conectado ? 'O número está pareado por QR Code.' : 'Conecte o número da empresa lendo um QR Code, com o passo a passo e o aviso de risco.'}>
          {conectado ? (
            <div className="flex flex-wrap items-center gap-3">
              <Botao variante="neutro" carregando={ocupado} onClick={() => chamar('/api/whatsapp/desconectar', { metodo: 'POST', corpo: {} }, 'WhatsApp desconectado.')}>Desconectar</Botao>
              <Botao variante="neutro" disabled={ocupado || !e.ligado} onClick={() => chamar('/api/whatsapp/teste', { metodo: 'POST', corpo: {} }, 'Mensagem de teste enviada para o WhatsApp da empresa.')}>Enviar teste</Botao>
              <span className="text-xs text-fg-subtle">O teste vai sempre para o WhatsApp informado em Configurações.</span>
            </div>
          ) : (
            <div className="space-y-2">
              <Botao onClick={() => setConexaoQr({ inicio: e.quedaEm ? 2 : 0 })}><QrCode className="h-4 w-4" aria-hidden="true" />{e.quedaEm ? 'Reconectar WhatsApp' : 'Conectar por QR Code'}</Botao>
              <p className="text-xs text-fg-subtle">O QR aparece só para você, vale por 1 minuto e não é guardado em lugar nenhum.</p>
            </div>
          )}
        </Cartao>
      ) : e.provedor.id === 'META_CLOUD' ? (
        <Cartao titulo="Conexão" descricao="A API oficial não usa QR Code: a conexão é feita pelas credenciais (token e número).">
          <div className="flex flex-wrap items-center gap-3">
            <Botao variante="neutro" disabled={ocupado || !e.ligado} onClick={() => chamar('/api/whatsapp/teste', { metodo: 'POST', corpo: {} }, 'Mensagem de teste enviada para o WhatsApp da empresa.')}>Enviar teste</Botao>
            <span className="text-xs text-fg-subtle">O teste vai sempre para o WhatsApp informado em Configurações.</span>
          </div>
        </Cartao>
      ) : (
      <Cartao titulo="Conexão" descricao={conectado ? 'O número está pareado.' : 'Gere um QR e leia com o celular do número da empresa.'}>
        {conectado ? (
          <div className="flex flex-wrap items-center gap-3">
            <Botao variante="neutro" carregando={ocupado} onClick={() => chamar('/api/whatsapp/desconectar', { metodo: 'POST', corpo: {} }, 'WhatsApp desconectado.')}>Desconectar</Botao>
            <Botao variante="neutro" disabled={ocupado || !e.ligado} onClick={() => chamar('/api/whatsapp/teste', { metodo: 'POST', corpo: {} }, 'Mensagem de teste enviada para o WhatsApp da empresa.')}>Enviar teste</Botao>
            <span className="text-xs text-fg-subtle">O teste vai sempre para o WhatsApp informado em Configurações.</span>
          </div>
        ) : (
          <div className="space-y-4">
            {!qr ? <Botao carregando={ocupado} onClick={gerarQr}><QrCode className="h-4 w-4" aria-hidden="true" />Gerar QR</Botao> : (
              <div className="space-y-3">
                <div className="inline-block rounded-xl border border-line bg-surface-2 p-4">
                  <p className="text-xs text-fg-subtle">{e.provedor.simulavel ? 'QR de simulação' : 'Leia com o WhatsApp do celular'} (expira em {segundos}s)</p>
                  {qr.imagem ? <img src={qr.qr} alt="QR code para conectar o WhatsApp" className="mt-2 h-56 w-56 bg-white p-2" /> : <p className="mt-1 break-all font-mono text-sm text-fg" data-testid="qr">{qr.qr}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {e.provedor.simulavel && <Botao carregando={ocupado} onClick={lerQr}>Simular leitura do QR</Botao>}
                  {!e.provedor.simulavel && <Botao carregando={ocupado} onClick={async () => { const r = await chamar('/api/whatsapp/atualizar', { metodo: 'POST', corpo: {} }, 'Estado atualizado.'); if (r.ok) setQr(null); }}>Já li o QR: atualizar</Botao>}
                  <Botao variante="neutro" onClick={() => setQr(null)}>Cancelar</Botao>
                </div>
              </div>
            )}
            <p className="text-xs text-fg-subtle">O QR aparece só para você, vale por 1 minuto e não é guardado em lugar nenhum.</p>
          </div>
        )}
      </Cartao>
      )}

      {e.risco && (
        <Cartao titulo="Aviso de risco de banimento" descricao="Este provedor usa o WhatsApp de forma não oficial. Leia antes de ligar os envios.">
          <div className="space-y-4">
            <div className="flex gap-3 rounded-xl border border-warn/40 bg-warn-soft p-4 text-sm text-fg">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden="true" />
              <div className="space-y-2">{e.risco.texto.split('\n\n').map((p) => <p key={p}>{p}</p>)}</div>
            </div>
            {e.risco.cienciaVigente ? <Aviso tom="sucesso">Ciência registrada em {quando(e.risco.cienciaEm)}.</Aviso> : (
              <>
                <label className="flex items-start gap-2 text-sm text-fg"><input type="checkbox" checked={li} onChange={(ev) => setLi(ev.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />Li e entendi o risco de o meu número ser restringido ou banido.</label>
                <Botao disabled={!li} carregando={ocupado} onClick={registrarCiencia}>Registrar ciência</Botao>
              </>
            )}
          </div>
        </Cartao>
      )}

      {e.provedor.simulavel && (
      <Cartao
        titulo="Caixa de simulação" descricao="Mensagens que o sistema enviaria."
        acoes={<div className="flex gap-2"><Botao variante="neutro" onClick={carregar}>Atualizar</Botao><Botao variante="neutro" disabled={caixa.length === 0 || ocupado} onClick={limpar}><Trash2 className="h-4 w-4" aria-hidden="true" />Limpar</Botao></div>}
        semPadding
      >
        {caixa.length === 0 ? <Vazio Icone={MessageSquare} titulo="Caixa vazia" texto="Ligue os envios e clique em “Enviar teste” para ver uma mensagem aqui." /> : (
          <ul className="divide-y divide-line">
            {caixa.map((m) => (
              <li key={m.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-subtle"><span>Para {m.para} · <Selo>{TIPOS[m.tipo] ?? m.tipo}</Selo>{m.comImagem && <span className="ml-1"><Selo tom="primario">com imagem</Selo></span>}</span><span>{quando(m.criadaEm)}</span></div>
                <p className="mt-1 whitespace-pre-wrap break-words rounded-xl rounded-tl-sm bg-primary-soft px-3 py-2 text-sm text-fg">{m.texto}</p>
              </li>
            ))}
          </ul>
        )}
      </Cartao>
      )}
      {conexaoQr && <ConexaoQr e={e} aoMudar={carregar} inicio={conexaoQr.inicio} aoFechar={() => setConexaoQr(null)} />}
    </Pagina>
  );
}
