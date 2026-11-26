import { useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarContato, formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Selo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import DetalheServico from './DetalheServico.jsx';
import { rotuloStatusCliente, textoServicos } from './ficha.js';
import { resumoDaRecorrencia, rotuloStatus } from './servicos.js';

// Ficha individual do cliente (U5): quem é, quantos serviços tem e em que situação está; abaixo, SERVIÇOS CONTRATADOS, cada um com o
// próprio valor, vencimento, recorrência e situação (nunca misturados). "Ver detalhes" abre pagamentos, pendentes e renovações DAQUELE serviço.
export default function FichaCliente({ cliente, aoFechar, aoGerenciarServicos }) {
  const [dados, setDados] = useState({ carregando: true, erro: '', ficha: null, servicos: [] });
  const [aberto, setAberto] = useState(null); // serviço cujo detalhe está aberto

  useEffect(() => {
    let vivo = true;
    Promise.all([chamarApi(`/api/clientes/${cliente.id}/ficha`), chamarApi(`/api/clientes/${cliente.id}/contratacoes`)]).then(([f, s]) => {
      if (!vivo) return;
      if (f.ok && s.ok) setDados({ carregando: false, erro: '', ficha: f.dados, servicos: s.dados });
      else setDados({ carregando: false, erro: f.dados?.erro || s.dados?.erro || 'Não foi possível carregar a ficha.', ficha: null, servicos: [] });
    });
    return () => { vivo = false; };
  }, [cliente.id]);

  if (aberto) return <DetalheServico servico={aberto} aoFechar={() => setAberto(null)} />;

  const { ficha, servicos } = dados;
  const st = ficha ? rotuloStatusCliente(ficha.status) : null;
  const vivos = servicos.filter((k) => !['CANCELADA', 'ENCERRADA'].includes(k.status));
  const encerrados = servicos.filter((k) => ['CANCELADA', 'ENCERRADA'].includes(k.status));

  const cartao = (k) => {
    const s = rotuloStatus(k.status);
    return (
      <li key={k.id} className="rounded-xl border border-line p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-base font-semibold text-fg">{k.nomeServico}</p>
            <p className="mt-0.5 text-sm text-fg-muted">{resumoDaRecorrencia(k)}</p>
          </div>
          <Selo tom={s.tom}>{s.texto}</Selo>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Valor</dt><dd className="mt-0.5 font-medium text-fg">{formatarReais(k.valorCentavos)}</dd></div>
          <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Próximo vencimento</dt><dd className="mt-0.5 font-medium text-fg">{k.proximoVencimento ? formatarData(k.proximoVencimento) : '—'}</dd></div>
          <div className="col-span-2 sm:col-span-1"><dt className="text-xs uppercase tracking-wide text-fg-subtle">Início</dt><dd className="mt-0.5 font-medium text-fg">{k.inicio ? formatarData(k.inicio) : '—'}</dd></div>
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">
          <Botao variante="neutro" onClick={() => setAberto(k)}>Ver detalhes</Botao>
        </div>
      </li>
    );
  };

  return (
    <Modal titulo={cliente.nome} descricao="Ficha do cliente" aoFechar={aoFechar} largura="max-w-3xl"
      rodape={<>{aoGerenciarServicos && <Botao variante="neutro" onClick={aoGerenciarServicos}><Layers className="h-4 w-4" aria-hidden="true" />Gerenciar serviços</Botao>}<Botao variante="neutro" onClick={aoFechar}>Fechar</Botao></>}>
      {dados.carregando && <p className="text-sm text-fg-muted" role="status">Carregando…</p>}
      {dados.erro && <Aviso tom="erro">{dados.erro}</Aviso>}
      {ficha && (
        <div className="space-y-6">
          <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
            <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Nome completo</dt><dd className="mt-1 font-medium text-fg">{ficha.nome}</dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">WhatsApp</dt><dd className="mt-1 font-medium text-fg">{ficha.contato ? formatarContato(ficha.contato) : '—'}</dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Serviços contratados</dt><dd className="mt-1 font-medium text-fg">{textoServicos(ficha.servicos)}</dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-fg-subtle">Status</dt><dd className="mt-1"><Selo tom={st.tom}>{st.texto}</Selo>{ficha.proximoVencimento && <span className="ml-2 text-fg-muted">próximo vencimento {formatarData(ficha.proximoVencimento)}</span>}</dd></div>
          </dl>

          <section aria-labelledby="titulo-servicos">
            <h3 id="titulo-servicos" className="mb-3 text-sm font-semibold uppercase tracking-wide text-fg-muted">Serviços contratados</h3>
            {vivos.length === 0 && encerrados.length === 0 && <p className="text-sm text-fg-muted">Este cliente ainda não tem serviços.</p>}
            {vivos.length > 0 && <ul className="space-y-3">{vivos.map(cartao)}</ul>}
            {encerrados.length > 0 && (
              <details className="mt-4">
                <summary className="cursor-pointer text-sm font-medium text-fg-muted hover:text-fg">Cancelados e encerrados ({encerrados.length})</summary>
                <ul className="mt-3 space-y-3">{encerrados.map(cartao)}</ul>
              </details>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
