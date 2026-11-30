import { useEffect, useState } from 'react';
import { chamarApi } from '../api.js';
import { formatarContato } from '../lib/datas.js';
import { Botao } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { rotuloQuantidade, textoRemocao } from './clientes-servicos.js';

// Confirmação de remoção do cliente: mostra QUEM é e o que acontece com os serviços vinculados, e só remove no botão "Confirmar remoção".
// O foco inicial fica em "Cancelar": Enter sem querer não remove nada. Cancelar não altera nenhum dado.
export default function RemoverCliente({ cliente, carregando = false, aoCancelar, aoConfirmar }) {
  const [ativos, setAtivos] = useState(null); // serviços vivos do cliente (dado real do servidor); null = carregando/indisponível

  useEffect(() => {
    let vivo = true;
    chamarApi(`/api/clientes/${cliente.id}/ficha`).then(({ ok, dados }) => { if (vivo && ok) setAtivos(dados.servicos.ativos); });
    return () => { vivo = false; };
  }, [cliente.id]);

  return (
    <Modal
      titulo="Tem certeza de que deseja remover este cliente?" descricao="Essa operação poderá afetar os serviços vinculados e os registros relacionados." aoFechar={aoCancelar} largura="max-w-md"
      rodape={(
        <>
          <Botao variante="neutro" onClick={aoCancelar} data-foco-inicial disabled={carregando}>Cancelar</Botao>
          <Botao variante="perigo" carregando={carregando} disabled={carregando} onClick={aoConfirmar}>Confirmar remoção</Botao>
        </>
      )}
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-4 rounded-xl border border-line bg-surface-2 p-4 text-sm">
          <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Cliente</dt><dd className="mt-0.5 font-medium text-fg">{cliente.nome}</dd></div>
          <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">WhatsApp</dt><dd className="mt-0.5 font-medium text-fg">{formatarContato(cliente.contato) || '—'}</dd></div>
          <div className="col-span-2"><dt className="text-xs uppercase tracking-wide text-fg-subtle">Serviços ativos</dt><dd className="mt-0.5 font-medium text-fg">{ativos === null ? 'Carregando…' : rotuloQuantidade(ativos)}</dd></div>
        </dl>
        <p className="text-sm text-fg-muted">{textoRemocao(ativos ?? 0)}</p>
      </div>
    </Modal>
  );
}
