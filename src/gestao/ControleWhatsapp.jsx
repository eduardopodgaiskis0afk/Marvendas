import { useCallback, useEffect, useState } from 'react';
import { OctagonPause, ShieldBan, ShieldCheck } from 'lucide-react';
import { Aviso, Botao, Campo, Cartao, Selo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { chamar } from './api.js';

const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');

// Confirmação com MOTIVO (obrigatório, vai para a auditoria) + senha + código.
function ConfirmarComMotivo({ titulo, descricao, doisFatores, perigo, rotulo, aoFechar, aoConfirmar }) {
  const [motivo, setMotivo] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const enviar = async (e) => {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true); setErro('');
    const r = await aoConfirmar({ motivo: motivo.trim(), senha, ...(doisFatores && { codigo }) });
    setOcupado(false);
    if (r) setErro(r);
  };
  const pronto = motivo.trim().length >= 3 && senha && (!doisFatores || codigo.length === 6);
  return (
    <Modal titulo={titulo} descricao={descricao} aoFechar={aoFechar}
      rodape={<><Botao variante="neutro" onClick={aoFechar}>Cancelar</Botao><Botao type="submit" form="form-controle-whatsapp" variante={perigo ? 'perigo' : 'primario'} carregando={ocupado} disabled={!pronto}>{rotulo}</Botao></>}>
      <form id="form-controle-whatsapp" onSubmit={enviar} className="space-y-4">
        <Campo id="cw-motivo" rotulo="Motivo (fica na auditoria e aparece para a empresa)" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} autoComplete="off" />
        <Campo id="cw-senha" rotulo="Sua senha (confirmação)" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" />
        {doisFatores && <Campo id="cw-codigo" rotulo="Código do aplicativo" value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" maxLength={6} autoComplete="one-time-code" />}
        {erro && <Aviso tom="perigo">{erro}</Aviso>}
      </form>
    </Modal>
  );
}

// O3: controle de EMERGÊNCIA do WhatsApp. Só metadados: conta, motivo e datas. Nada de mensagens, números ou credenciais.
export default function ControleWhatsapp({ doisFatores }) {
  const avisar = useToast();
  const [estado, setEstado] = useState(null);
  const [contas, setContas] = useState([]);
  const [contaId, setContaId] = useState('');
  const [acao, setAcao] = useState(null); // { tipo: 'bloquear' | 'desbloquear' | 'pausar' | 'retomar', conta? }
  const [erroCarga, setErroCarga] = useState('');

  const carregar = useCallback(async () => {
    const [r, c] = await Promise.all([chamar('GET', '/whatsapp-controle'), chamar('GET', '/contas')]);
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return; }
    if (r.ok) { setEstado(r.dados); setErroCarga(''); } else setErroCarga(r.dados.erro || 'Não foi possível carregar o controle do WhatsApp.');
    if (c.ok) setContas(c.dados.contas ?? []);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
  useEffect(() => { carregar(); }, [carregar]);

  const bloqueadas = new Set((estado?.bloqueios ?? []).map((b) => b.contaId));
  const livres = contas.filter((c) => !bloqueadas.has(c.id));

  const executar = async (conf) => {
    const caminho = acao.tipo === 'bloquear' ? `/whatsapp-controle/contas/${acao.conta.id}/bloquear`
      : acao.tipo === 'desbloquear' ? `/whatsapp-controle/contas/${acao.conta.id}/desbloquear` : '/whatsapp-controle/pausa-global';
    const corpo = acao.tipo === 'pausar' || acao.tipo === 'retomar' ? { ativa: acao.tipo === 'pausar', ...conf } : conf;
    const r = await chamar('POST', caminho, corpo);
    if (!r.ok) {
      if (r.status === 401 && !r.dados.erro) { window.dispatchEvent(new Event('sessao-expirada')); return null; }
      return r.dados.erro || 'Não foi possível concluir.';
    }
    setEstado(r.dados);
    setAcao(null);
    setContaId('');
    avisar({ bloquear: 'WhatsApp da conta bloqueado. O número é desconectado em alguns segundos.', desbloquear: 'WhatsApp da conta liberado. A empresa precisa conectar de novo.', pausar: 'Envios pausados para todas as contas.', retomar: 'Envios retomados.' }[acao.tipo], 'sucesso');
    return null;
  };

  const pausa = estado?.pausaGlobal;
  return (
    <Cartao titulo="Controle de emergência do WhatsApp" descricao="Pare os envios na hora, sem ver mensagens. Toda ação pede motivo, senha e código, e fica na auditoria.">
      {erroCarga && <Aviso tom="perigo">{erroCarga}</Aviso>}
      {!estado ? <p className="text-sm text-fg-muted">Carregando…</p> : (
        <div className="space-y-6">
          <section aria-labelledby="cw-pausa" className="space-y-2">
            <h3 id="cw-pausa" className="text-sm font-semibold text-fg">Pausa geral</h3>
            {pausa
              ? <Aviso tom="alerta"><strong>Envios pausados para todas as contas</strong> desde {quando(pausa.em)}. Motivo: {pausa.motivo}</Aviso>
              : <p className="text-sm text-fg-muted">Nenhuma pausa ativa. Com a pausa, nenhuma conta envia mensagens (ninguém é desconectado).</p>}
            {pausa
              ? <Botao onClick={() => setAcao({ tipo: 'retomar' })}><ShieldCheck className="h-4 w-4" aria-hidden="true" />Retomar envios</Botao>
              : <Botao variante="perigo" onClick={() => setAcao({ tipo: 'pausar' })}><OctagonPause className="h-4 w-4" aria-hidden="true" />Pausar todos os envios</Botao>}
          </section>

          <section aria-labelledby="cw-contas" className="space-y-3">
            <h3 id="cw-contas" className="text-sm font-semibold text-fg">Contas com o WhatsApp bloqueado</h3>
            {estado.bloqueios.length === 0 ? <p className="text-sm text-fg-muted">Nenhuma conta bloqueada.</p> : (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {estado.bloqueios.map((b) => (
                  <li key={b.contaId} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                    <div className="space-y-0.5">
                      <p className="font-medium text-fg">{b.nome ?? `Conta ${b.contaId}`}</p>
                      <p className="text-fg-muted">Bloqueada em {quando(b.bloqueadoEm)} · {b.motivo}</p>
                      <Selo tom={b.aplicadoEm ? 'sucesso' : 'alerta'}>{b.aplicadoEm ? `Número desconectado em ${quando(b.aplicadoEm)}` : 'Aguardando o sistema desconectar (alguns segundos)'}</Selo>
                    </div>
                    <Botao variante="neutro" onClick={() => setAcao({ tipo: 'desbloquear', conta: { id: b.contaId, nome: b.nome } })}>Desbloquear</Botao>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-[14rem] flex-col gap-1 text-sm text-fg">
                <span>Bloquear o WhatsApp de uma conta</span>
                <select value={contaId} onChange={(e) => setContaId(e.target.value)} className="h-10 rounded-xl border border-line bg-surface px-3 text-sm text-fg">
                  <option value="">Escolha a conta…</option>
                  {livres.map((c) => <option key={c.id} value={c.id}>{c.nome} (#{c.id})</option>)}
                </select>
              </label>
              <Botao variante="perigo" disabled={!contaId} onClick={() => { const c = contas.find((x) => String(x.id) === contaId); setAcao({ tipo: 'bloquear', conta: { id: c.id, nome: c.nome } }); }}>
                <ShieldBan className="h-4 w-4" aria-hidden="true" />Bloquear
              </Botao>
            </div>
          </section>
        </div>
      )}

      {acao && (
        <ConfirmarComMotivo
          doisFatores={doisFatores} perigo={acao.tipo === 'bloquear' || acao.tipo === 'pausar'}
          titulo={{ bloquear: `Bloquear o WhatsApp de ${acao.conta?.nome}?`, desbloquear: `Desbloquear o WhatsApp de ${acao.conta?.nome}?`, pausar: 'Pausar os envios de todas as contas?', retomar: 'Retomar os envios?' }[acao.tipo]}
          descricao={{ bloquear: 'Nenhuma mensagem sai desta conta e o número dela é desconectado. Ela só volta quando você desbloquear (e a empresa conectar de novo).', desbloquear: 'A empresa volta a poder conectar e enviar.', pausar: 'Nenhuma conta envia mensagens enquanto a pausa estiver ativa. Ninguém é desconectado.', retomar: 'As contas voltam a enviar normalmente.' }[acao.tipo]}
          rotulo={{ bloquear: 'Bloquear', desbloquear: 'Desbloquear', pausar: 'Pausar tudo', retomar: 'Retomar' }[acao.tipo]}
          aoFechar={() => setAcao(null)} aoConfirmar={executar}
        />
      )}
    </Cartao>
  );
}
