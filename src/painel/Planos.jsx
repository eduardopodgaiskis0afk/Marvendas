import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarReais, reaisParaCentavos } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { produtoDaApi } from './adaptadores.js';

// Planos de serviço do revendedor (a API ainda os chama de "produtos"). A T26 acrescenta imagem por plano.
export default function Planos({ produtos, definirProdutos, clientes, erroCarga, podeEscrever }) {
  const avisar = useToast();
  const [aberto, setAberto] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [nome, setNome] = useState('');
  const [valor, setValor] = useState('');
  const [comValidade, setComValidade] = useState(false);
  const [diasValidade, setDiasValidade] = useState('');
  const [erro, setErro] = useState('');
  const [excluir, setExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);

  const fechar = () => { setAberto(false); setNome(''); setValor(''); setComValidade(false); setDiasValidade(''); setErro(''); };

  const salvar = async (evento) => {
    evento.preventDefault();
    if (salvando) return;
    if (!nome.trim()) return setErro('Informe o nome do plano.');
    const valorCentavos = reaisParaCentavos(valor);
    if (valorCentavos === null) return setErro('Informe um valor válido, como 29,90.');
    if (comValidade && (!diasValidade || parseInt(diasValidade, 10) <= 0)) return setErro('Informe a quantidade de dias de validade.');

    setSalvando(true);
    setErro('');
    const { ok, dados } = await chamarApi('/api/produtos', {
      metodo: 'POST',
      corpo: { nome: nome.trim(), valorCentavos, diasValidade: comValidade ? parseInt(diasValidade, 10) : null },
    });
    setSalvando(false);
    if (!ok) return setErro(dados?.erro || 'Não foi possível salvar o plano.');
    definirProdutos((atual) => [produtoDaApi(dados), ...atual]);
    avisar('Plano criado.', 'sucesso');
    return fechar();
  };

  const remover = async () => {
    setExcluindo(true);
    const { ok, status, dados } = await chamarApi(`/api/produtos/${excluir.id}`, { metodo: 'DELETE' });
    setExcluindo(false);
    if (ok || status === 404) {
      definirProdutos((atual) => atual.filter((p) => p.id !== excluir.id));
      avisar('Plano removido.', 'sucesso');
    } else avisar(dados?.erro || 'Não foi possível remover o plano.', 'erro');
    setExcluir(null);
  };

  const usoDoPlano = (p) => clientes.filter((c) => c.produtoId === p.id).length;
  const colunas = [
    { id: 'nome', rotulo: 'Nome', valor: (p) => p.nome, render: (p) => <span className="font-medium">{p.nome}</span> },
    { id: 'preco', rotulo: 'Preço', valor: (p) => p.valor, render: (p) => formatarReais(Math.round(p.valor * 100)) },
    { id: 'duracao', rotulo: 'Duração', valor: (p) => p.diasValidade, render: (p) => (p.comValidade ? `${p.diasValidade} dias` : <Selo>Sem validade</Selo>) },
    { id: 'clientes', rotulo: 'Clientes', valor: usoDoPlano, render: usoDoPlano, alinhar: 'right' },
  ];

  return (
    <Pagina
      titulo="Planos" descricao="Os planos que você vende aos seus clientes."
      acoes={podeEscrever && <Botao onClick={() => setAberto(true)}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar plano</Botao>}
    >
      <DataTable
        colunas={colunas} linhas={produtos} chave={(p) => p.id} erro={erroCarga} descricao="Lista de planos"
        textoBusca={(p) => `${p.nome} ${p.valor}`} prefsId="planos"
        vazio={{ titulo: 'Nenhum plano ainda', texto: 'Crie o primeiro plano para poder cadastrar clientes.', acao: podeEscrever && <Botao onClick={() => setAberto(true)}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar plano</Botao> }}
        acoes={podeEscrever ? (p) => <Botao variante="fantasma" aria-label={`Remover o plano ${p.nome}`} title="Remover" onClick={() => setExcluir(p)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao> : undefined}
      />

      {aberto && (
        <Modal titulo="Adicionar plano" descricao="Nome, valor e, se houver, a validade em dias." aoFechar={fechar}
          rodape={<><Botao variante="neutro" onClick={fechar}>Cancelar</Botao><Botao type="submit" form="form-plano" carregando={salvando}>Salvar plano</Botao></>}>
          <form id="form-plano" onSubmit={salvar} className="space-y-4">
            <Campo id="plano-nome" rotulo="Nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Plano mensal" data-foco-inicial />
            <Campo id="plano-valor" rotulo="Valor (R$)" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="29,90" inputMode="decimal" />
            <label className="flex items-center gap-2 text-sm text-fg">
              <input type="checkbox" checked={comValidade} onChange={(e) => setComValidade(e.target.checked)} className="h-4 w-4 accent-[rgb(var(--primary))]" />
              Este plano tem validade (renova a cada período)
            </label>
            {comValidade && <Campo id="plano-dias" rotulo="Validade em dias" type="number" min="1" value={diasValidade} onChange={(e) => setDiasValidade(e.target.value)} placeholder="30" />}
            {erro && <Aviso tom="erro">{erro}</Aviso>}
          </form>
        </Modal>
      )}

      {excluir && <Confirmar titulo="Remover plano" perigo rotuloConfirmar="Remover" carregando={excluindo} aoCancelar={() => setExcluir(null)} aoConfirmar={remover} texto={`Remover o plano “${excluir.nome}”? Ele sai da lista; clientes e cobranças antigas continuam com ele.`} />}
    </Pagina>
  );
}
