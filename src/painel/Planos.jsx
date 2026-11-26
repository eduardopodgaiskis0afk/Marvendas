import { useState } from 'react';
import { ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarReais, reaisParaCentavos } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { produtoDaApi } from './adaptadores.js';

// Planos de serviço do revendedor (a API ainda os chama de "produtos"): preço, duração, imagem e quanto cada um rende.
const TIPOS_IMAGEM = ['image/png', 'image/jpeg', 'image/webp'];
const IMAGEM_MAX = 500_000;

async function enviarImagem(id, arquivo) {
  try {
    const r = await fetch(`/api/produtos/${id}/imagem`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': arquivo.type || 'application/octet-stream' }, body: arquivo });
    if (r.ok) return { ok: true };
    const dados = await r.json().catch(() => null);
    return { ok: false, erro: dados?.erro || 'Não foi possível enviar a imagem.' };
  } catch { return { ok: false, erro: 'Não foi possível conectar ao servidor.' }; }
}

function Miniatura({ plano, versao }) {
  if (!plano.temImagem) return <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-surface-2 text-fg-subtle"><ImagePlus className="h-4 w-4" aria-hidden="true" /></span>;
  return <img src={`/api/produtos/${plano.id}/imagem?v=${versao ?? 0}`} alt={`Imagem do plano ${plano.nome}`} className="h-10 w-10 rounded-lg border border-line object-cover" />;
}

export default function Planos({ produtos, definirProdutos, clientes, erroCarga, podeEscrever }) {
  const avisar = useToast();
  const [aberto, setAberto] = useState(false);
  const [editando, setEditando] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [nome, setNome] = useState('');
  const [valor, setValor] = useState('');
  const [comValidade, setComValidade] = useState(false);
  const [diasValidade, setDiasValidade] = useState('');
  const [arquivo, setArquivo] = useState(null);
  const [previa, setPrevia] = useState('');
  const [removerImagem, setRemoverImagem] = useState(false);
  const [versoes, setVersoes] = useState({});
  const [erro, setErro] = useState('');
  const [excluir, setExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);

  const limparPrevia = () => { if (previa) URL.revokeObjectURL(previa); setPrevia(''); };
  const fechar = () => { setAberto(false); setEditando(null); setNome(''); setValor(''); setComValidade(false); setDiasValidade(''); setArquivo(null); limparPrevia(); setRemoverImagem(false); setErro(''); };
  const abrirNovo = () => { fechar(); setAberto(true); };
  const abrirEdicao = (p) => {
    fechar();
    setEditando(p); setNome(p.nome); setValor(p.valor.toFixed(2).replace('.', ',')); setComValidade(p.comValidade); setDiasValidade(p.diasValidade ?? ''); setAberto(true);
  };

  const escolherImagem = (e) => {
    const f = e.target.files?.[0];
    setErro(''); limparPrevia(); setArquivo(null);
    if (!f) return;
    if (!TIPOS_IMAGEM.includes(f.type)) return setErro('Use uma imagem PNG, JPEG ou WebP.');
    if (f.size > IMAGEM_MAX) return setErro('Imagem grande demais (máximo 500 KB).');
    setArquivo(f); setPrevia(URL.createObjectURL(f)); setRemoverImagem(false);
    return undefined;
  };

  const salvar = async (evento) => {
    evento.preventDefault();
    if (salvando) return;
    if (!nome.trim()) return setErro('Informe o nome do plano.');
    const valorCentavos = reaisParaCentavos(valor);
    if (valorCentavos === null) return setErro('Informe um valor válido, como 29,90.');
    if (comValidade && (!diasValidade || parseInt(diasValidade, 10) <= 0)) return setErro('Informe a quantidade de dias de validade.');

    setSalvando(true);
    setErro('');
    const { ok, dados } = await chamarApi(editando ? `/api/produtos/${editando.id}` : '/api/produtos', {
      metodo: editando ? 'PUT' : 'POST',
      corpo: { nome: nome.trim(), valorCentavos, diasValidade: comValidade ? parseInt(diasValidade, 10) : null },
    });
    if (!ok) { setSalvando(false); return setErro(dados?.erro || 'Não foi possível salvar o plano.'); }

    let salvo = produtoDaApi(dados);
    let aviso = '';
    if (arquivo) {
      const r = await enviarImagem(salvo.id, arquivo);
      if (r.ok) { salvo = { ...salvo, temImagem: true }; setVersoes((v) => ({ ...v, [salvo.id]: (v[salvo.id] ?? 0) + 1 })); } else aviso = r.erro;
    } else if (removerImagem && editando?.temImagem) {
      const r = await chamarApi(`/api/produtos/${salvo.id}/imagem`, { metodo: 'DELETE' });
      if (r.ok) salvo = { ...salvo, temImagem: false };
    }
    setSalvando(false);
    definirProdutos((atual) => (editando ? atual.map((p) => (p.id === salvo.id ? salvo : p)) : [salvo, ...atual]));
    if (aviso) avisar(`Plano salvo, mas a imagem não foi enviada: ${aviso}`, 'erro'); else avisar(editando ? 'Plano atualizado.' : 'Plano criado.', 'sucesso');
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
  const temReceita = produtos.some((p) => p.receitaCentavos !== null);
  const colunas = [
    { id: 'imagem', rotulo: 'Imagem', valor: (p) => (p.temImagem ? 1 : 0), render: (p) => <Miniatura plano={p} versao={versoes[p.id]} /> },
    { id: 'nome', rotulo: 'Nome', valor: (p) => p.nome, render: (p) => <span className="font-medium">{p.nome}</span> },
    { id: 'preco', rotulo: 'Preço', valor: (p) => p.valor, render: (p) => formatarReais(Math.round(p.valor * 100)) },
    { id: 'duracao', rotulo: 'Duração', valor: (p) => p.diasValidade, render: (p) => (p.comValidade ? `${p.diasValidade} dias` : <Selo>Sem validade</Selo>) },
    { id: 'clientes', rotulo: 'Clientes', valor: usoDoPlano, render: usoDoPlano, alinhar: 'right' },
    ...(temReceita ? [{ id: 'receita', rotulo: 'Receita', valor: (p) => p.receitaCentavos ?? 0, render: (p) => formatarReais(p.receitaCentavos ?? 0), alinhar: 'right' }] : []),
  ];
  const botaoNovo = podeEscrever && <Botao onClick={abrirNovo}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar plano</Botao>;
  const imagemAtual = !removerImagem && editando?.temImagem && !previa;

  return (
    <Pagina titulo="Planos" descricao="Os planos que você vende aos seus clientes, com a imagem enviada na mensagem." acoes={botaoNovo}>
      <DataTable
        colunas={colunas} linhas={produtos} chave={(p) => p.id} erro={erroCarga} descricao="Lista de planos"
        textoBusca={(p) => `${p.nome} ${p.valor}`} prefsId="planos"
        vazio={{ titulo: 'Nenhum plano ainda', texto: 'Crie o primeiro plano para poder cadastrar clientes.', acao: botaoNovo }}
        acoes={podeEscrever ? (p) => (
          <>
            <Botao variante="fantasma" aria-label={`Editar o plano ${p.nome}`} title="Editar" onClick={() => abrirEdicao(p)}><Pencil className="h-4 w-4" aria-hidden="true" /></Botao>
            <Botao variante="fantasma" aria-label={`Remover o plano ${p.nome}`} title="Remover" onClick={() => setExcluir(p)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao>
          </>
        ) : undefined}
      />

      {aberto && (
        <Modal titulo={editando ? 'Editar plano' : 'Adicionar plano'} descricao="Nome, valor, validade em dias e a imagem do plano." aoFechar={fechar}
          rodape={<><Botao variante="neutro" onClick={fechar}>Cancelar</Botao><Botao type="submit" form="form-plano" carregando={salvando}>Salvar plano</Botao></>}>
          <form id="form-plano" onSubmit={salvar} className="space-y-4">
            <Campo id="plano-nome" rotulo="Nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Plano mensal" maxLength={80} data-foco-inicial />
            <Campo id="plano-valor" rotulo="Valor (R$)" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="29,90" inputMode="decimal" />
            <label className="flex items-center gap-2 text-sm text-fg">
              <input type="checkbox" checked={comValidade} onChange={(e) => setComValidade(e.target.checked)} className="h-4 w-4 accent-[rgb(var(--primary))]" />
              Este plano tem validade (renova a cada período)
            </label>
            {comValidade && <Campo id="plano-dias" rotulo="Validade em dias" type="number" min="1" value={diasValidade} onChange={(e) => setDiasValidade(e.target.value)} placeholder="30" />}
            <div>
              <span className="mb-1.5 block text-sm font-medium text-fg">Imagem do plano</span>
              <div className="flex items-center gap-3">
                {previa ? <img src={previa} alt="Prévia da imagem escolhida" className="h-16 w-16 rounded-lg border border-line object-cover" />
                  : imagemAtual ? <img src={`/api/produtos/${editando.id}/imagem?v=${versoes[editando.id] ?? 0}`} alt="Imagem atual do plano" className="h-16 w-16 rounded-lg border border-line object-cover" />
                    : <span className="flex h-16 w-16 items-center justify-center rounded-lg bg-surface-2 text-fg-subtle"><ImagePlus className="h-5 w-5" aria-hidden="true" /></span>}
                <div className="space-y-1">
                  <input id="plano-imagem" type="file" accept="image/png,image/jpeg,image/webp" onChange={escolherImagem} className="block text-sm text-fg-muted file:mr-3 file:rounded-lg file:border file:border-line-strong file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg" aria-label="Escolher imagem do plano" />
                  <p className="text-xs text-fg-subtle">PNG, JPEG ou WebP, até 500 KB, de 32 a 2000 pixels. Dados da foto (como localização) são removidos.</p>
                  {imagemAtual && <button type="button" onClick={() => setRemoverImagem(true)} className="text-xs font-medium text-danger hover:underline">Remover imagem atual</button>}
                </div>
              </div>
            </div>
            {erro && <Aviso tom="erro">{erro}</Aviso>}
          </form>
        </Modal>
      )}

      {excluir && <Confirmar titulo="Remover plano" perigo rotuloConfirmar="Remover" carregando={excluindo} aoCancelar={() => setExcluir(null)} aoConfirmar={remover} texto={`Remover o plano “${excluir.nome}”? Ele sai da lista; clientes e cobranças antigas continuam com ele.`} />}
    </Pagina>
  );
}
