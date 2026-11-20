import { useCallback, useEffect, useState } from 'react';
import { chamar } from './api.js';
import { Botao, Campo, Cartao } from './ui.jsx';

// Contas dos compradores vistas pelo Super ADM: SÓ assinatura (nome, situação) e números/checklist agregados.
// Nada de clientes finais, planos, WhatsApp (QR/mensagens) ou credenciais: esses dados nem existem nesta API.
const ROTULO = { ATIVO: 'Ativo', PENDENTE: 'Pendente', TEMPORARIO: 'Temporário', DESATIVADO: 'Desativado' };
const COR = { ATIVO: 'text-emerald-400', PENDENTE: 'text-amber-300', TEMPORARIO: 'text-sky-300', DESATIVADO: 'text-rose-400' };
// Espelha as transições do servidor (que é quem decide); aqui só poupa cliques inválidos.
const PERMITIDAS = { PENDENTE: ['ATIVO', 'TEMPORARIO', 'DESATIVADO'], ATIVO: ['DESATIVADO'], TEMPORARIO: ['ATIVO', 'DESATIVADO'], DESATIVADO: ['ATIVO', 'TEMPORARIO'] };
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '');

const Sim = ({ ok }) => <span className={ok ? 'text-emerald-400' : 'text-slate-500'}>{ok ? 'Sim' : 'Não'}</span>;

export default function Contas({ confirmar, pronto, carregando }) {
  const [contas, setContas] = useState(null);
  const [sel, setSel] = useState('');
  const [para, setPara] = useState('');
  const [motivo, setMotivo] = useState('');
  const [fim, setFim] = useState('');

  const carregar = useCallback(async () => {
    const r = await chamar('GET', '/contas');
    if (r.ok) setContas(r.dados.contas);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  const conta = contas?.find((c) => String(c.id) === sel);
  const opcoes = conta && !conta.usoProprio ? PERMITIDAS[conta.status] : [];

  const aplicar = () => confirmar(
    `/contas/${conta.id}/status`,
    { para, motivo, ...(para === 'TEMPORARIO' && fim ? { ate: new Date(`${fim}T23:59:59`).toISOString() } : {}) },
    `Conta de ${conta.nome}: agora ${ROTULO[para]}.`,
    () => { setPara(''); setMotivo(''); setFim(''); carregar(); },
  );

  return (
    <Cartao titulo="Contas dos compradores">
      {!contas ? <p className="text-sm text-slate-400">Carregando…</p> : contas.length === 0 ? (
        <p className="text-sm text-slate-400">Nenhuma conta ainda.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-slate-500">
              <th className="py-2 pr-3 font-normal">Comprador</th><th className="pr-3 font-normal">Situação</th><th className="pr-3 font-normal">Em uso</th>
              <th className="pr-3 font-normal">WhatsApp</th><th className="font-normal">Pagamento</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-800">
              {contas.map((c) => (
                <tr key={c.id} className={String(c.id) === sel ? 'bg-slate-800/60' : ''}>
                  <td className="py-2 pr-3 text-white">
                    <button type="button" className="text-left hover:text-violet-300" onClick={() => { setSel(String(c.id)); setPara(''); }}>{c.nome}</button>
                    {c.usoProprio && <span className="ml-2 rounded bg-violet-600/30 px-1.5 py-0.5 text-xs text-violet-200">meu ambiente</span>}
                  </td>
                  <td className={`pr-3 ${COR[c.status]}`}>{ROTULO[c.status]}{c.temporarioAte ? ` até ${fmt(c.temporarioAte)}` : ''}</td>
                  <td className="pr-3 text-slate-300">{c.clientesEmUso} / {c.limite ?? '—'}</td>
                  <td className="pr-3"><Sim ok={c.whatsappConectado} /></td>
                  <td><Sim ok={c.pagamentoConfigurado} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {conta && (
        <div className="mt-5 space-y-3 border-t border-slate-800 pt-4">
          <p className="text-sm text-slate-300">Alterar a situação de <strong className="text-white">{conta.nome}</strong> (agora {ROTULO[conta.status]}).</p>
          {conta.usoProprio ? <p className="text-xs text-slate-500">A conta de uso próprio é sempre ativa.</p> : (
            <>
              <div>
                <label htmlFor="nova-situacao" className="block text-sm text-slate-300 mb-1.5">Nova situação</label>
                <select id="nova-situacao" value={para} onChange={(e) => setPara(e.target.value)} className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-sm text-white">
                  <option value="">Escolha…</option>
                  {opcoes.map((o) => <option key={o} value={o}>{ROTULO[o]}</option>)}
                </select>
              </div>
              {para === 'TEMPORARIO' && <div><label htmlFor="fim-temp" className="block text-sm text-slate-300 mb-1.5">Acesso temporário até</label><input id="fim-temp" type="date" value={fim} onChange={(e) => setFim(e.target.value)} className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-sm text-white" /></div>}
              <Campo rotulo="Motivo (fica registrado)" valor={motivo} aoMudar={setMotivo} maxLength={160} />
              <Botao tipo="button" carregando={carregando} disabled={!pronto || !para || motivo.trim().length < 3 || (para === 'TEMPORARIO' && !fim)} onClick={aplicar}>Aplicar (usa a confirmação acima)</Botao>
            </>
          )}
        </div>
      )}
    </Cartao>
  );
}
