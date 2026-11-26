import { useCallback, useMemo, useState } from 'react';
import { chamarApi } from '../api.js';
import { Aviso, Botao, Campo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { MODALIDADES, VALIDADES_RAPIDAS, formularioDeEdicao, mensagemCobranca, montarAlteracao } from './servicos.js';

const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';

// Editar um serviço. A pergunta do escopo é obrigatória: "só a próxima cobrança" (valor e vencimento) ou "esta e as futuras".
// O histórico anterior nunca muda; o servidor registra cada campo alterado.
export default function EditarServico({ servico: k, aoFechar, aoSalvar, aoConflito }) {
  const [f, setF] = useState(() => formularioDeEdicao(k));
  const [escopo, setEscopo] = useState('');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const fechar = useCallback(() => aoFechar(), [aoFechar]);
  const mudar = (campo) => (e) => setF((a) => ({ ...a, [campo]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const soProxima = escopo === 'PROXIMA';
  const resultado = useMemo(() => montarAlteracao(k, f, escopo, motivo), [k, f, escopo, motivo]);
  const validadeRapida = f.validadeDias === '' || VALIDADES_RAPIDAS.includes(Number(f.validadeDias));

  const salvar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    if (resultado.erro) return setErro(resultado.erro);
    setSalvando(true);
    setErro('');
    const { ok, status, dados } = await chamarApi(`/api/contratacoes/${k.id}`, { metodo: 'PATCH', corpo: resultado.corpo });
    setSalvando(false);
    if (ok) return aoSalvar(dados.contratacao, mensagemCobranca(dados.cobranca?.acao));
    if (status === 409 && dados?.contratacao) aoConflito(dados.contratacao);
    return setErro(dados?.erro || 'Não foi possível salvar a alteração.');
  };

  return (
    <Modal
      titulo={`Editar ${k.nomeServico}`} descricao="O histórico anterior e as cobranças já pagas não mudam." aoFechar={fechar} largura="max-w-2xl"
      rodape={<><Botao variante="neutro" onClick={fechar}>Cancelar</Botao><Botao type="submit" form="form-editar-servico" carregando={salvando}>Salvar alteração</Botao></>}
    >
      <form id="form-editar-servico" onSubmit={salvar} className="space-y-5">
        <fieldset className="rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-medium text-fg">Esta alteração vale para</legend>
          <label className="flex items-start gap-2 text-sm text-fg">
            <input type="radio" name="escopo" value="FUTURAS" checked={escopo === 'FUTURAS'} onChange={() => setEscopo('FUTURAS')} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
            <span><strong>Esta e as próximas cobranças</strong><br /><span className="text-fg-muted">Muda o serviço daqui para frente. Se mudar o vencimento, o novo dia vira o dia fixo.</span></span>
          </label>
          <label className="mt-3 flex items-start gap-2 text-sm text-fg">
            <input type="radio" name="escopo" value="PROXIMA" checked={escopo === 'PROXIMA'} onChange={() => setEscopo('PROXIMA')} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />
            <span><strong>Só a próxima cobrança</strong><br /><span className="text-fg-muted">Só valor e vencimento. Depois dela, tudo volta ao normal.</span></span>
          </label>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Campo id="ed-valor" rotulo="Valor (R$)" value={f.valor} onChange={mudar('valor')} inputMode="decimal" />
          <Campo id="ed-prox" rotulo="Próximo vencimento" type="date" value={f.proximoVencimento} onChange={mudar('proximoVencimento')} />
          <Campo id="ed-nome" rotulo="Nome do serviço" value={f.nomeServico} onChange={mudar('nomeServico')} maxLength={80} disabled={soProxima} />
          <Campo id="ed-inicio" rotulo="Início do serviço" type="date" value={f.inicio} onChange={mudar('inicio')} disabled={soProxima} />
          <div>
            <label htmlFor="ed-modalidade" className="mb-1.5 block text-sm font-medium text-fg">Recorrência</label>
            <select id="ed-modalidade" value={f.modalidade} onChange={mudar('modalidade')} disabled={soProxima} className={CLASSE}>
              {MODALIDADES.map((m) => <option key={m.id} value={m.id}>{m.rotulo}</option>)}
            </select>
          </div>
          {f.modalidade === 'DATA_FIXA_MENSAL' && <Campo id="ed-dia" rotulo="Dia do mês" type="number" min="1" max="31" value={f.diaFixo} onChange={mudar('diaFixo')} disabled={soProxima} />}
          {(f.modalidade === 'INTERVALO_DIAS' || f.modalidade === 'INTERVALO_MESES') && <Campo id="ed-intervalo" rotulo={f.modalidade === 'INTERVALO_DIAS' ? 'A cada quantos dias' : 'A cada quantos meses'} type="number" min="1" value={f.intervalo} onChange={mudar('intervalo')} disabled={soProxima} />}
          {f.modalidade === 'PERSONALIZADA' && <Campo id="ed-datas" rotulo="Datas dos vencimentos" value={f.datas} onChange={mudar('datas')} placeholder="15/01/2027, 20/03/2027" disabled={soProxima} ajuda="DD/MM/AAAA, separadas por vírgula." />}
          <Campo id="ed-validade" rotulo="Validade (dias)" type="number" min="1" max="3650" value={f.validadeDias} onChange={mudar('validadeDias')} disabled={soProxima} ajuda={validadeRapida ? 'Em branco = sem validade definida.' : undefined} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Campo id="ed-antes" rotulo="Avisos antes do vencimento (dias)" value={f.antes} onChange={mudar('antes')} disabled={soProxima} />
          <Campo id="ed-apos" rotulo="Avisos depois do vencimento (dias)" value={f.apos} onChange={mudar('apos')} disabled={soProxima} />
          <label className="flex items-center gap-2 text-sm text-fg sm:col-span-2">
            <input type="checkbox" checked={f.noVencimento} onChange={mudar('noVencimento')} disabled={soProxima} className="h-4 w-4 accent-[rgb(var(--primary))]" />
            Avisar também no dia do vencimento
          </label>
        </div>

        <Campo id="ed-motivo" rotulo="Motivo (opcional)" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} ajuda="Fica registrado no histórico." />
        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </form>
    </Modal>
  );
}
