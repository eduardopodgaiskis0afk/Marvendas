import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Ban, CircleDollarSign, History, Layers, MessageSquare, Pause, Pencil, Play, Plus } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import DataTable from '../ui/DataTable.jsx';
import { useToast } from '../ui/toast.js';
import AcaoServico from './AcaoServico.jsx';
import AdicionarServico from './AdicionarServico.jsx';
import DetalheServico from './DetalheServico.jsx';
import EditarServico from './EditarServico.jsx';
import EnviarMensagem from './EnviarMensagem.jsx';
import { avisarNotificacoes } from './notificacoes-evento.js';
import { resumoDaRecorrencia, rotuloStatus } from './servicos.js';

function SeloProximo({ k }) {
  if (k.status === 'SUSPENSA' || k.status === 'CANCELADA' || k.status === 'ENCERRADA' || k.diasRestantes === null) return null;
  const d = k.diasRestantes;
  if (d < 0) return <Selo tom="perigo">Venceu há {Math.abs(d)} dia{Math.abs(d) > 1 ? 's' : ''}</Selo>;
  if (d === 0) return <Selo tom="alerta">Vence hoje</Selo>;
  if (d <= 3) return <Selo tom="alerta">Em {d} dia{d > 1 ? 's' : ''}</Selo>;
  return <Selo tom="sucesso">Em {d} dias</Selo>;
}

// Serviços (contratações) de UM cliente. Cada um tem suas próprias regras; mudar um nunca afeta os outros nem o plano.
export default function Servicos({ cliente, produtos, podeEscrever, aoVoltar }) {
  const avisar = useToast();
  const [servicos, setServicos] = useState(null);
  const [erro, setErro] = useState('');
  const [adicionando, setAdicionando] = useState(false);
  const [modal, setModal] = useState(null); // { tipo: 'editar'|'suspender'|'reativar'|'cancelar'|'detalhe', k }
  const fecharModal = useCallback(() => setModal(null), []);
  // o servidor devolve o serviço já atualizado (ou, num conflito, o estado atual): troca só essa linha
  const trocar = useCallback((novo) => setServicos((lista) => lista?.map((x) => (x.id === novo.id ? novo : x)) ?? lista), []);
  const [pagando, setPagando] = useState(false);
  const conflito = useCallback((atual) => { trocar(atual); }, [trocar]);

  const carregar = useCallback(async () => {
    const { ok, dados } = await chamarApi(`/api/clientes/${cliente.id}/contratacoes`);
    if (ok) { setServicos(dados); setErro(''); } else setErro(dados?.erro || 'Não foi possível carregar os serviços.');
  }, [cliente.id]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial dos dados da tela
  useEffect(() => { carregar(); }, [carregar]);

  if (adicionando) {
    return (
      <AdicionarServico
        cliente={cliente} produtos={produtos} aoVoltar={() => setAdicionando(false)}
        aoCriar={(novo) => { setAdicionando(false); avisar(novo.status === 'AGENDADA' ? 'Serviço adicionado e agendado.' : 'Serviço adicionado.', 'sucesso'); carregar(); }}
      />
    );
  }

  const colunas = [
    { id: 'servico', rotulo: 'Serviço', valor: (k) => k.nomeServico, render: (k) => (<div><span className="font-medium">{k.nomeServico}</span>{k.origem === 'CLIENTE_LEGADO' && <span className="ml-2 text-xs text-fg-subtle">do cadastro do cliente</span>}</div>) },
    { id: 'valor', rotulo: 'Valor', valor: (k) => k.valorCentavos, render: (k) => formatarReais(k.valorCentavos), alinhar: 'right' },
    { id: 'recorrencia', rotulo: 'Recorrência', valor: (k) => resumoDaRecorrencia(k), render: (k) => resumoDaRecorrencia(k) },
    { id: 'proximo', rotulo: 'Próximo vencimento', valor: (k) => k.proximoVencimento, render: (k) => (<div className="flex flex-wrap items-center gap-2"><span>{k.proximoVencimento ? formatarData(k.proximoVencimento) : '—'}</span><SeloProximo k={k} /></div>) },
    { id: 'inicio', rotulo: 'Início', valor: (k) => k.inicio, render: (k) => formatarData(k.inicio), oculta: true },
    { id: 'validade', rotulo: 'Validade', valor: (k) => k.validadeDias ?? 0, render: (k) => (k.validadeDias ? `${k.validadeDias} dias` : <span className="text-fg-subtle">—</span>), oculta: true },
    { id: 'status', rotulo: 'Situação', valor: (k) => k.status, render: (k) => { const s = rotuloStatus(k.status); return <Selo tom={s.tom}>{s.texto}</Selo>; } },
  ];

  const registrarPagamento = async () => {
    if (pagando) return;
    setPagando(true);
    const { k } = modal;
    const { ok, status, dados } = await chamarApi(`/api/contratacoes/${k.id}/pagamento`, { metodo: 'POST', corpo: { versao: k.versao } });
    setPagando(false);
    setModal(null);
    if (ok) {
      trocar(dados.contratacao);
      avisarNotificacoes();
      avisar(dados.contratacao.proximoVencimento ? `Pagamento registrado. Próximo vencimento: ${formatarData(dados.contratacao.proximoVencimento)}.` : 'Pagamento registrado. O serviço foi encerrado.', 'sucesso');
    } else {
      if (status === 409 && dados?.contratacao) trocar(dados.contratacao);
      avisar(dados?.erro || 'Não foi possível registrar o pagamento.', 'erro');
    }
  };

  const editavel = (k) => podeEscrever && k.origem === 'MANUAL' && !['CANCELADA', 'ENCERRADA'].includes(k.status);
  const botaoAdicionar = podeEscrever && <Botao onClick={() => setAdicionando(true)}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar serviço</Botao>;
  return (
    <Pagina
      titulo={`Serviços de ${cliente.nome}`}
      descricao="Cada serviço tem valor, vencimento, recorrência e avisos próprios."
      acoes={<><Botao variante="neutro" onClick={aoVoltar}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Voltar aos clientes</Botao>{botaoAdicionar}</>}
    >
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {!erro && servicos === null ? <p className="text-sm text-fg-muted" role="status">Carregando…</p> : (
        <DataTable
          colunas={colunas} linhas={servicos ?? []} chave={(k) => k.id} descricao={`Serviços de ${cliente.nome}`} prefsId="servicos"
          textoBusca={(k) => `${k.nomeServico} ${resumoDaRecorrencia(k)}`}
          acoes={(k) => (
            <>
              <Botao variante="fantasma" aria-label={`Histórico de ${k.nomeServico}`} title="Histórico e cobranças" onClick={() => setModal({ tipo: 'detalhe', k })}><History className="h-4 w-4" aria-hidden="true" /></Botao>
              {k.origem === 'MANUAL' && k.status === 'ATIVA' && k.proximoVencimento && <Botao variante="fantasma" aria-label={`Registrar pagamento de ${k.nomeServico}`} title="Registrar pagamento" onClick={() => setModal({ tipo: 'pagamento', k })}><CircleDollarSign className="h-4 w-4" aria-hidden="true" /></Botao>}
              {podeEscrever && !['CANCELADA', 'ENCERRADA'].includes(k.status) && <Botao variante="fantasma" aria-label={`Enviar mensagem sobre ${k.nomeServico}`} title="Enviar mensagem" onClick={() => setModal({ tipo: 'mensagem', k })}><MessageSquare className="h-4 w-4" aria-hidden="true" /></Botao>}
              {editavel(k) && <Botao variante="fantasma" aria-label={`Editar ${k.nomeServico}`} title="Editar" onClick={() => setModal({ tipo: 'editar', k })}><Pencil className="h-4 w-4" aria-hidden="true" /></Botao>}
              {editavel(k) && k.status === 'ATIVA' && <Botao variante="fantasma" aria-label={`Suspender ${k.nomeServico}`} title="Suspender" onClick={() => setModal({ tipo: 'suspender', k })}><Pause className="h-4 w-4" aria-hidden="true" /></Botao>}
              {editavel(k) && k.status === 'SUSPENSA' && <Botao variante="fantasma" aria-label={`Reativar ${k.nomeServico}`} title="Reativar" onClick={() => setModal({ tipo: 'reativar', k })}><Play className="h-4 w-4" aria-hidden="true" /></Botao>}
              {editavel(k) && <Botao variante="fantasma" aria-label={`Cancelar ${k.nomeServico}`} title="Cancelar serviço" onClick={() => setModal({ tipo: 'cancelar', k })}><Ban className="h-4 w-4" aria-hidden="true" /></Botao>}
            </>
          )}
          vazio={{ titulo: 'Nenhum serviço ainda', texto: 'Adicione o primeiro serviço deste cliente.', Icone: Layers, acao: botaoAdicionar || undefined }}
        />
      )}
      {modal?.tipo === 'editar' && <EditarServico servico={modal.k} aoFechar={fecharModal} aoConflito={conflito} aoSalvar={(novo, aviso) => { trocar(novo); setModal(null); avisar(aviso ? `Serviço atualizado. ${aviso}` : 'Serviço atualizado.', 'sucesso'); }} />}
      {['suspender', 'reativar', 'cancelar'].includes(modal?.tipo) && <AcaoServico tipo={modal.tipo} servico={modal.k} aoFechar={fecharModal} aoConflito={conflito} aoConcluir={(novo) => { trocar(novo); setModal(null); avisar(modal.tipo === 'suspender' ? 'Serviço suspenso.' : modal.tipo === 'reativar' ? 'Serviço reativado.' : 'Serviço cancelado.', 'sucesso'); }} />}
      {modal?.tipo === 'pagamento' && <Confirmar titulo="Registrar pagamento" rotuloConfirmar="Registrar pagamento" carregando={pagando} aoCancelar={fecharModal} aoConfirmar={registrarPagamento} texto={`Confirmar o pagamento de ${formatarReais(modal.k.valorCentavos)} de ${modal.k.nomeServico}, com vencimento em ${formatarData(modal.k.proximoVencimento)}? O próximo vencimento é calculado pela regra do serviço.`} />}
      {modal?.tipo === 'mensagem' && <EnviarMensagem cliente={cliente} contratacaoId={modal.k.id} aoFechar={fecharModal} aoEnviado={fecharModal} />}
      {modal?.tipo === 'detalhe' && <DetalheServico servico={modal.k} aoFechar={fecharModal} />}
    </Pagina>
  );
}
