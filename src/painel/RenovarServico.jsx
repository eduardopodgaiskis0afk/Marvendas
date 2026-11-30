import { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { avisarNotificacoes } from './notificacoes-evento.js';
import { avisoRenovacao, pedidoDeRenovacao } from './clientes-servicos.js';
import { resumoDaRecorrencia } from './servicos.js';

// Confirmação de renovação de UM serviço. Nada acontece ao abrir: só o botão "Confirmar renovação" chama a API, e só para este serviço
// (os outros serviços do cliente nunca são tocados). O clique duplo é barrado aqui (trava síncrona) e no servidor (compare-and-swap
// pela versão / pelo vencimento visto): pedido repetido = 409, nunca duas renovações.
// `aoConcluir({ novoVencimento })` quando renovou; `aoConcluir({ conflito: true })` quando o serviço já tinha mudado (a tela recarrega).
export default function RenovarServico({ cliente, servico: k, aoFechar, aoConcluir }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const trava = useRef(false);
  const aviso = avisoRenovacao(k);

  const confirmar = async () => {
    if (trava.current) return;
    trava.current = true;
    setEnviando(true);
    setErro('');
    const { caminho, corpo } = pedidoDeRenovacao(k);
    const { ok, status, dados } = await chamarApi(caminho, { metodo: 'POST', corpo });
    trava.current = false;
    setEnviando(false);
    if (ok) {
      avisarNotificacoes();
      return aoConcluir({ novoVencimento: dados?.contratacao?.proximoVencimento ?? dados?.vencimento ?? null });
    }
    if (status === 409) return aoConcluir({ conflito: true, erro: dados?.erro });
    return setErro(dados?.erro || 'Não foi possível renovar o serviço.');
  };

  const linhas = [
    ['Cliente', cliente.nome],
    ['Serviço', k.nomeServico],
    ['Valor', formatarReais(k.valorCentavos)],
    ['Vencimento atual', k.proximoVencimento ? formatarData(k.proximoVencimento) : '—'],
    ['Ciclo', resumoDaRecorrencia(k)],
  ];
  return (
    <Modal
      titulo="Confirmar renovação?" descricao="Você está prestes a renovar apenas o serviço abaixo. Os outros serviços deste cliente não mudam." aoFechar={aoFechar} largura="max-w-md"
      rodape={(
        <>
          <Botao variante="neutro" onClick={aoFechar} data-foco-inicial disabled={enviando}>Cancelar</Botao>
          <Botao carregando={enviando} disabled={enviando} onClick={confirmar}><RefreshCw className="h-4 w-4" aria-hidden="true" />Confirmar renovação</Botao>
        </>
      )}
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-4 rounded-xl border border-line bg-surface-2 p-4 text-sm">
          {linhas.map(([r, v]) => <div key={r}><dt className="text-xs uppercase tracking-wide text-fg-subtle">{r}</dt><dd className="mt-0.5 font-medium text-fg">{v}</dd></div>)}
        </dl>
        {aviso && <Aviso tom="info">{aviso}</Aviso>}
        <p className="text-sm text-fg-muted">Ao confirmar, o pagamento do vencimento atual é registrado e o próximo vencimento é calculado pela regra deste serviço. Fica no histórico.</p>
        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}
