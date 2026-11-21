import { useCallback, useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import { Aviso, Botao, Campo, Pagina, Selo } from '../ui/blocos.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { chamar } from './api.js';

// Revendedores = usuários do sistema (os compradores). O Super Admin vê SÓ a assinatura (nome, situação, validade) e
// números/checklist agregados. Clientes finais, planos, mensagens e chaves deles nem existem nesta API.
const ROTULO = { ATIVO: 'Ativo', PENDENTE: 'Pendente', TEMPORARIO: 'Temporário', DESATIVADO: 'Desativado' };
const TOM = { ATIVO: 'sucesso', PENDENTE: 'alerta', TEMPORARIO: 'primario', DESATIVADO: 'perigo' };
// Espelha as transições do servidor (que é quem decide); aqui só poupa cliques inválidos.
const PERMITIDAS = { PENDENTE: ['ATIVO', 'TEMPORARIO', 'DESATIVADO'], ATIVO: ['DESATIVADO'], TEMPORARIO: ['ATIVO', 'DESATIVADO'], DESATIVADO: ['ATIVO', 'TEMPORARIO'] };
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');
const Sim = ({ ok }) => (ok ? <Selo tom="sucesso">Sim</Selo> : <Selo>Não</Selo>);

export default function Revendedores({ usuario }) {
  const avisar = useToast();
  const doisFatores = usuario?.doisFatores === true;
  const [contas, setContas] = useState(null);
  const [erro, setErro] = useState('');
  const [alvo, setAlvo] = useState(null);
  const [para, setPara] = useState('');
  const [motivo, setMotivo] = useState('');
  const [fim, setFim] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    const r = await chamar('GET', '/contas');
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return; }
    if (r.ok) { setContas(r.dados.contas); setErro(''); } else setErro(r.dados.erro || 'Não foi possível carregar os revendedores.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  const abrir = (c) => { setAlvo(c); setPara(''); setMotivo(''); setFim(''); setSenha(''); setCodigo(''); setErroForm(''); };
  const fechar = () => setAlvo(null);

  const aplicar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    setSalvando(true);
    setErroForm('');
    const corpo = { para, motivo, senha, ...(doisFatores && { codigo }), ...(para === 'TEMPORARIO' && fim ? { ate: new Date(`${fim}T23:59:59`).toISOString() } : {}) };
    const r = await chamar('POST', `/contas/${alvo.id}/status`, corpo);
    setSalvando(false);
    if (!r.ok) return setErroForm(r.dados.erro || 'Não foi possível alterar a situação.');
    avisar(`${alvo.nome}: agora ${ROTULO[para]}.`, 'sucesso');
    fechar();
    return carregar();
  };

  const colunas = [
    { id: 'nome', rotulo: 'Revendedor', valor: (c) => c.nome, render: (c) => <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{c.nome}</span>{c.usoProprio && <Selo tom="primario">meu negócio</Selo>}</div> },
    { id: 'situacao', rotulo: 'Situação', valor: (c) => c.status, render: (c) => <div className="flex flex-wrap items-center gap-2"><Selo tom={TOM[c.status]}>{ROTULO[c.status]}</Selo>{c.temporarioAte && <span className="text-xs text-fg-muted">até {fmt(c.temporarioAte)}</span>}</div> },
    { id: 'uso', rotulo: 'Em uso', valor: (c) => c.clientesEmUso, render: (c) => `${c.clientesEmUso} / ${c.limite ?? '—'}`, alinhar: 'right' },
    { id: 'whatsapp', rotulo: 'WhatsApp', valor: (c) => (c.whatsappConectado ? 1 : 0), render: (c) => <Sim ok={c.whatsappConectado} /> },
    { id: 'pagamento', rotulo: 'Pagamento', valor: (c) => (c.pagamentoConfigurado ? 1 : 0), render: (c) => <Sim ok={c.pagamentoConfigurado} /> },
    { id: 'desde', rotulo: 'Desde', valor: (c) => c.criadaEm, render: (c) => fmt(c.criadaEm), oculta: true },
    { id: 'origem', rotulo: 'Origem', valor: (c) => c.origem, render: (c) => c.origem, oculta: true },
  ];

  return (
    <Pagina titulo="Revendedores" descricao="Quem usa o sistema: assinatura, situação e uso. Você não vê clientes, planos, mensagens nem chaves deles.">
      <DataTable
        colunas={colunas} linhas={contas ?? []} chave={(c) => c.id} carregando={contas === null && !erro} erro={erro} descricao="Lista de revendedores" prefsId="revendedores"
        textoBusca={(c) => `${c.nome} ${ROTULO[c.status]}`}
        vazio={{ titulo: 'Nenhum revendedor ainda', texto: 'Quando alguém se cadastrar ou comprar um plano, aparece aqui.' }}
        acoes={(c) => (c.usoProprio ? <span className="text-xs text-fg-subtle">sempre ativa</span> : <Botao variante="neutro" onClick={() => abrir(c)} title="Alterar a situação"><Pencil className="h-4 w-4" aria-hidden="true" /><span className="hidden lg:inline">Alterar situação</span></Botao>)}
      />

      {alvo && (
        <Modal titulo={`Alterar situação: ${alvo.nome}`} descricao={`Agora: ${ROTULO[alvo.status]}. A mudança fica registrada com o motivo.`} aoFechar={fechar}
          rodape={<><Botao variante="neutro" onClick={fechar}>Cancelar</Botao><Botao type="submit" form="form-situacao" carregando={salvando} disabled={!para || motivo.trim().length < 3 || !senha || (doisFatores && codigo.length !== 6) || (para === 'TEMPORARIO' && !fim)}>Aplicar</Botao></>}>
          <form id="form-situacao" onSubmit={aplicar} className="space-y-4">
            <div>
              <label htmlFor="rev-para" className="mb-1.5 block text-sm font-medium text-fg">Nova situação</label>
              <select id="rev-para" value={para} onChange={(e) => setPara(e.target.value)} data-foco-inicial className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <option value="">Escolha…</option>
                {(PERMITIDAS[alvo.status] ?? []).map((s) => <option key={s} value={s}>{ROTULO[s]}</option>)}
              </select>
            </div>
            {para === 'TEMPORARIO' && <Campo id="rev-fim" rotulo="Acesso temporário até" type="date" value={fim} onChange={(e) => setFim(e.target.value)} />}
            <Campo id="rev-motivo" rotulo="Motivo (fica registrado)" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={160} placeholder="Ex.: pagou direto no Pix" />
            <Campo id="rev-senha" rotulo="Sua senha (confirmação)" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" />
            {doisFatores && <Campo id="rev-codigo" rotulo="Código do aplicativo" value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" maxLength={6} autoComplete="one-time-code" />}
            {erroForm && <Aviso tom="erro">{erroForm}</Aviso>}
          </form>
        </Modal>
      )}
    </Pagina>
  );
}
