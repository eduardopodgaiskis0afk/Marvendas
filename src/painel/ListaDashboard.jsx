import { useEffect, useState } from 'react';
import { chamarApi } from '../api.js';
import { formatarContato, formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Selo } from '../ui/blocos.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';

// Lista aberta pelos cartões do Dashboard (U2/U3). Os dados vêm de /api/dashboard/lista, que usa as MESMAS definições dos contadores.
// O servidor decide o que cada papel vê (sem permissão financeira o valor vem como null e aparece "—").
const STATUS_CLIENTE = { ATIVO: ['sucesso', 'Ativo'], EXPIRA_HOJE: ['alerta', 'Vence hoje'], INADIMPLENTE: ['perigo', 'Vencido'], SEM_SERVICO: ['neutro', 'Sem serviço'] };
const STATUS_COBRANCA = { PENDENTE: ['alerta', 'Pendente'], REVISAO_MANUAL: ['perigo', 'Em revisão'], SEM_COBRANCA: ['neutro', 'Cobrança ainda não gerada'] };
const STATUS_SERVICO = { ATIVA: ['sucesso', 'Ativo'], AGENDADA: ['primario', 'Agendado'] };

const TITULOS = {
  total: ['Todos os clientes', 'Todos os clientes cadastrados.'],
  inadimplentes: ['Inadimplentes', 'Serviços com vencimento já passado. Pago, suspenso, cancelado e cortesia não entram.'],
  ativos: ['Clientes ativos', 'Clientes com serviço ativo e vencimento de hoje em diante.'],
  'expiram-hoje': ['Expiram hoje', 'Serviços que vencem hoje.'],
};
const selo = (mapa, chave) => { const [tom, texto] = mapa[chave] ?? ['neutro', chave]; return <Selo tom={tom}>{texto}</Selo>; };
const contato = (v) => (v ? formatarContato(v) : <span className="text-fg-subtle">—</span>);
const data = (v) => (v ? formatarData(v) : <span className="text-fg-subtle">—</span>);

function colunasDe(tipo, dinheiro) {
  const nome = { id: 'nome', rotulo: 'Cliente', valor: (l) => l.nome, render: (l) => <span className="font-medium">{l.nome}</span> };
  if (tipo === 'total') return [
    nome,
    { id: 'contato', rotulo: 'WhatsApp', valor: (l) => l.contato ?? '', render: (l) => contato(l.contato) },
    { id: 'servicos', rotulo: 'Serviços', valor: (l) => l.servicos, render: (l) => l.servicos, alinhar: 'right' },
    { id: 'status', rotulo: 'Status', valor: (l) => l.status, render: (l) => selo(STATUS_CLIENTE, l.status) },
    { id: 'venc', rotulo: 'Próximo vencimento', valor: (l) => l.proximoVencimento ?? '9999', render: (l) => data(l.proximoVencimento) },
  ];
  if (tipo === 'ativos') return [
    nome,
    { id: 'contato', rotulo: 'WhatsApp', valor: (l) => l.contato ?? '', render: (l) => contato(l.contato) },
    { id: 'servicos', rotulo: 'Serviços ativos', valor: (l) => l.servicos, render: (l) => <span title={l.nomesServicos.join(', ')}>{l.servicos}: {l.nomesServicos.join(', ')}</span> },
    { id: 'status', rotulo: 'Situação', valor: (l) => l.status, render: (l) => selo(STATUS_CLIENTE, l.status) },
    { id: 'venc', rotulo: 'Próximo vencimento', valor: (l) => l.proximoVencimento ?? '9999', render: (l) => data(l.proximoVencimento) },
  ];
  if (tipo === 'inadimplentes') return [
    nome,
    { id: 'servico', rotulo: 'Serviço vencido', valor: (l) => l.servico, render: (l) => l.servico },
    { id: 'valor', rotulo: 'Valor pendente', valor: (l) => l.valorCentavos ?? -1, render: (l) => (l.valorCentavos === null ? <span className="text-fg-subtle">—</span> : dinheiro(l.valorCentavos)), alinhar: 'right' },
    { id: 'venc', rotulo: 'Vencimento', valor: (l) => l.vencimento, render: (l) => data(l.vencimento) },
    { id: 'atraso', rotulo: 'Dias de atraso', valor: (l) => l.diasAtraso, render: (l) => `${l.diasAtraso} ${l.diasAtraso === 1 ? 'dia' : 'dias'}`, alinhar: 'right' },
    { id: 'cobranca', rotulo: 'Cobrança', valor: (l) => l.statusCobranca, render: (l) => selo(STATUS_COBRANCA, l.statusCobranca) },
  ];
  return [
    nome,
    { id: 'servico', rotulo: 'Serviço', valor: (l) => l.servico, render: (l) => l.servico },
    { id: 'exp', rotulo: 'Data de expiração', valor: (l) => l.dataExpiracao, render: (l) => data(l.dataExpiracao) },
    { id: 'status', rotulo: 'Status', valor: (l) => l.statusServico, render: (l) => selo(STATUS_SERVICO, l.statusServico) },
    { id: 'pag', rotulo: 'Situação do pagamento', valor: (l) => l.situacaoPagamento, render: (l) => selo(STATUS_COBRANCA, l.situacaoPagamento) },
  ];
}

export default function ListaDashboard({ tipo, oculto = false, aoFechar }) {
  const [estado, setEstado] = useState({ carregando: true, erro: '', linhas: [] });
  useEffect(() => {
    let vivo = true;
    chamarApi(`/api/dashboard/lista?tipo=${encodeURIComponent(tipo)}`).then((r) => {
      if (!vivo) return;
      setEstado(r.ok ? { carregando: false, erro: '', linhas: r.dados.linhas } : { carregando: false, erro: r.dados?.erro || 'Não foi possível carregar a lista.', linhas: [] });
    });
    return () => { vivo = false; };
  }, [tipo]);

  const [titulo, descricao] = TITULOS[tipo];
  const dinheiro = (c) => (oculto ? 'R$ ••••' : formatarReais(c));
  const clientes = new Set(estado.linhas.map((l) => l.clienteId)).size;
  const resumo = !estado.carregando && !estado.erro && (tipo === 'inadimplentes' || tipo === 'expiram-hoje')
    ? `${clientes} ${clientes === 1 ? 'cliente' : 'clientes'} · ${estado.linhas.length} ${estado.linhas.length === 1 ? 'serviço' : 'serviços'}` : null;

  return (
    <Modal titulo={titulo} descricao={resumo ? `${descricao} ${resumo}.` : descricao} aoFechar={aoFechar} largura="max-w-5xl">
      <DataTable
        colunas={colunasDe(tipo, dinheiro)} linhas={estado.linhas} chave={(l) => (l.servicoId ? `${l.clienteId}-${l.servicoId}` : l.clienteId)}
        carregando={estado.carregando} erro={estado.erro} descricao={titulo} porPaginaInicial={10}
        vazio={{ titulo: 'Nenhum registro', texto: 'Nada para mostrar nesta lista agora.' }}
      />
    </Modal>
  );
}
