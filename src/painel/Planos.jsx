import { useRef, useState } from 'react';
import { ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarReais, reaisParaCentavos } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, Pagina, Selo } from '../ui/blocos.jsx';
import Confirmar from '../ui/Confirmar.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { produtoDaApi } from './adaptadores.js';
import { CUSTOS_MAX, calcularLucro, centavosParaCampo, custosDoFormulario, margemTexto } from './custos.js';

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
  const [modPadrao, setModPadrao] = useState('');
  const [diaPadrao, setDiaPadrao] = useState('');
  const [intPadrao, setIntPadrao] = useState('');
  const [limiteTelas, setLimiteTelas] = useState('');
  const [custos, setCustos] = useState([]); // linhas { id, nome, valor, descricao } — só o administrador vê e edita (privado)
  const proximoId = useRef(1);
  const linhaVazia = () => ({ id: proximoId.current++, nome: '', valor: '', descricao: '' });
  const [arquivo, setArquivo] = useState(null);
  const [previa, setPrevia] = useState('');
  const [removerImagem, setRemoverImagem] = useState(false);
  const [versoes, setVersoes] = useState({});
  const [erro, setErro] = useState('');
  const [excluir, setExcluir] = useState(null);
  const [excluindo, setExcluindo] = useState(false);

  const limparPrevia = () => { if (previa) URL.revokeObjectURL(previa); setPrevia(''); };
  const fechar = () => { setAberto(false); setEditando(null); setNome(''); setValor(''); setComValidade(false); setDiasValidade(''); setModPadrao(''); setDiaPadrao(''); setIntPadrao(''); setLimiteTelas(''); setCustos([]); setArquivo(null); limparPrevia(); setRemoverImagem(false); setErro(''); };
  const abrirNovo = () => { fechar(); setAberto(true); };
  const abrirEdicao = (p) => {
    fechar();
    setEditando(p); setNome(p.nome); setValor(p.valor.toFixed(2).replace('.', ',')); setComValidade(p.comValidade); setDiasValidade(p.diasValidade ?? ''); setModPadrao(p.modalidadePadrao ?? ''); setDiaPadrao(p.diaFixoPadrao ?? ''); setLimiteTelas(p.limiteTelas ?? ''); setCustos((p.custos ?? []).map((c) => ({ id: proximoId.current++, nome: c.nome, valor: centavosParaCampo(c.valorCentavos), descricao: c.descricao ?? '' }))); setIntPadrao(p.intervaloPadrao ?? ''); setAberto(true);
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
    const custosLidos = podeEscrever ? custosDoFormulario(custos) : { custos: undefined };
    if (custosLidos.erro) return setErro(custosLidos.erro);
    const limite = String(limiteTelas).trim() === '' ? null : Number(limiteTelas);
    if (limite !== null && (!Number.isInteger(limite) || limite < 1 || limite > 99)) return setErro('O limite de telas deve ser um número de 1 a 99 (ou vazio para sem limite).');

    const usaDia = modPadrao === 'DATA_FIXA_MENSAL' || modPadrao === 'INTERVALO_MESES';
    const usaInt = modPadrao === 'INTERVALO_DIAS' || modPadrao === 'INTERVALO_MESES';
    if (usaInt && !(Number.isInteger(Number(intPadrao)) && Number(intPadrao) >= 1)) return setErro('Informe o intervalo padrão da recorrência.');
    setSalvando(true);
    setErro('');
    const { ok, dados } = await chamarApi(editando ? `/api/produtos/${editando.id}` : '/api/produtos', {
      metodo: editando ? 'PUT' : 'POST',
      corpo: {
        nome: nome.trim(), valorCentavos, diasValidade: comValidade ? parseInt(diasValidade, 10) : null, limiteTelas: limite, ...(custosLidos.custos !== undefined && { custos: custosLidos.custos }),
        ...(modPadrao && { modalidadePadrao: modPadrao, ...(usaDia && diaPadrao !== '' && { diaFixoPadrao: Number(diaPadrao) }), ...(usaInt && { intervaloPadrao: Number(intPadrao) }) }),
      },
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
    if (dados.clientesAcimaDoLimite > 0) avisar(`${dados.clientesAcimaDoLimite} cliente(s) deste plano já têm mais telas que o novo limite. Eles não foram alterados.`, 'info');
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
  const temCustos = produtos.some((p) => p.custos !== null); // só o administrador recebe custos
  const vendaCentavos = reaisParaCentavos(valor) ?? 0;
  const resumo = calcularLucro(vendaCentavos, custosDoFormulario(custos).custos ?? []);
  const colunas = [
    { id: 'imagem', rotulo: 'Imagem', valor: (p) => (p.temImagem ? 1 : 0), render: (p) => <Miniatura plano={p} versao={versoes[p.id]} /> },
    { id: 'nome', rotulo: 'Nome', valor: (p) => p.nome, render: (p) => <span className="font-medium">{p.nome}</span> },
    { id: 'preco', rotulo: 'Preço', valor: (p) => p.valor, render: (p) => formatarReais(Math.round(p.valor * 100)) },
    { id: 'duracao', rotulo: 'Duração', valor: (p) => p.diasValidade, render: (p) => (p.comValidade ? `${p.diasValidade} dias` : <Selo>Sem validade</Selo>) },
    { id: 'telas', rotulo: 'Limite de telas', valor: (p) => p.limiteTelas ?? 0, render: (p) => (p.limiteTelas === null ? <span className="text-fg-subtle">Sem limite</span> : p.limiteTelas), alinhar: 'right' },
    { id: 'clientes', rotulo: 'Clientes', valor: usoDoPlano, render: usoDoPlano, alinhar: 'right' },
    ...(temCustos ? [
      { id: 'custo', rotulo: 'Custos', valor: (p) => p.custoTotalCentavos ?? 0, render: (p) => formatarReais(p.custoTotalCentavos ?? 0), alinhar: 'right', oculta: true },
      { id: 'lucro', rotulo: 'Lucro estimado', valor: (p) => p.lucroEstimadoCentavos ?? 0, render: (p) => formatarReais(p.lucroEstimadoCentavos ?? 0), alinhar: 'right', oculta: true },
      { id: 'margem', rotulo: 'Margem', valor: (p) => p.margemPercentual ?? -1, render: (p) => margemTexto(p.margemPercentual), alinhar: 'right', oculta: true },
    ] : []),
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
            <Campo id="plano-telas" rotulo="Limite de telas (opcional)" type="number" min="1" max="99" value={limiteTelas} onChange={(e) => setLimiteTelas(e.target.value)} placeholder="Sem limite" ajuda="Quantas telas cada cliente deste plano pode ter. Vazio = sem limite. Baixar o limite não altera clientes que já existem." />
            {podeEscrever && (
              <fieldset className="rounded-xl border border-line p-4">
                <legend className="px-1 text-sm font-medium text-fg">Custos do serviço (opcional)</legend>
                <p className="mb-3 text-xs text-fg-subtle">Para saber o lucro estimado. É uma informação privada da gestão: não aparece para clientes, em mensagens, no link de pagamento nem para quem não tem acesso financeiro. O custo vale na hora do pagamento.</p>
                <div className="space-y-3">
                  {custos.map((c, i) => (
                    <div key={c.id} className="grid grid-cols-1 gap-2 sm:grid-cols-[1.4fr_0.8fr_1.4fr_auto] sm:items-end">
                      <Campo id={`custo-nome-${c.id}`} rotulo={i === 0 ? 'Nome do custo' : 'Nome'} value={c.nome} onChange={(e) => setCustos((l) => l.map((x) => (x.id === c.id ? { ...x, nome: e.target.value } : x)))} maxLength={80} placeholder="Ex.: Revisão dos equipamentos" />
                      <Campo id={`custo-valor-${c.id}`} rotulo="Valor (R$)" value={c.valor} onChange={(e) => setCustos((l) => l.map((x) => (x.id === c.id ? { ...x, valor: e.target.value } : x)))} inputMode="decimal" placeholder="10,00" />
                      <Campo id={`custo-desc-${c.id}`} rotulo="Descrição (opcional)" value={c.descricao} onChange={(e) => setCustos((l) => l.map((x) => (x.id === c.id ? { ...x, descricao: e.target.value } : x)))} maxLength={200} />
                      <Botao variante="fantasma" aria-label={`Remover o custo ${c.nome || i + 1}`} title="Remover custo" onClick={() => setCustos((l) => l.filter((x) => x.id !== c.id))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Botao>
                    </div>
                  ))}
                </div>
                {custos.length < CUSTOS_MAX && <Botao variante="neutro" className="mt-3" onClick={() => setCustos((l) => [...l, linhaVazia()])}><Plus className="h-4 w-4" aria-hidden="true" />Adicionar custo</Botao>}
                <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-surface-2 p-3 text-sm sm:grid-cols-4" aria-live="polite">
                  <div><dt className="text-xs text-fg-subtle">Valor de venda</dt><dd className="font-medium text-fg">{formatarReais(vendaCentavos)}</dd></div>
                  <div><dt className="text-xs text-fg-subtle">Total de custos</dt><dd className="font-medium text-fg">{formatarReais(resumo.custoTotalCentavos)}</dd></div>
                  <div><dt className="text-xs text-fg-subtle">Lucro estimado</dt><dd className={`font-medium ${resumo.lucroEstimadoCentavos < 0 ? 'text-danger' : 'text-success'}`}>{formatarReais(resumo.lucroEstimadoCentavos)}</dd></div>
                  <div><dt className="text-xs text-fg-subtle">Margem estimada</dt><dd className="font-medium text-fg">{margemTexto(resumo.margemPercentual)}</dd></div>
                </dl>
              </fieldset>
            )}
            <fieldset className="rounded-xl border border-line p-4">
              <legend className="px-1 text-sm font-medium text-fg">Recorrência padrão (opcional)</legend>
              <p className="mb-3 text-xs text-fg-subtle">Só preenche serviços novos deste plano. Cada cliente pode mudar, e mudar aqui não altera serviços já criados.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="plano-mod" className="mb-1.5 block text-sm font-medium text-fg">Modalidade</label>
                  <select id="plano-mod" value={modPadrao} onChange={(e) => setModPadrao(e.target.value)} className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    <option value="">Automática (pela validade)</option>
                    <option value="DATA_FIXA_MENSAL">Mensal, em data fixa</option>
                    <option value="INTERVALO_DIAS">A cada N dias</option>
                    <option value="INTERVALO_MESES">A cada N meses</option>
                    <option value="UNICA">Pagamento único</option>
                  </select>
                </div>
                {(modPadrao === 'INTERVALO_DIAS' || modPadrao === 'INTERVALO_MESES') && <Campo id="plano-int" rotulo={modPadrao === 'INTERVALO_DIAS' ? 'A cada quantos dias' : 'A cada quantos meses'} type="number" min="1" max={modPadrao === 'INTERVALO_DIAS' ? 3650 : 24} value={intPadrao} onChange={(e) => setIntPadrao(e.target.value)} />}
                {(modPadrao === 'DATA_FIXA_MENSAL' || modPadrao === 'INTERVALO_MESES') && <Campo id="plano-dia" rotulo="Dia do mês (opcional)" type="number" min="1" max="31" value={diaPadrao} onChange={(e) => setDiaPadrao(e.target.value)} ajuda="Em branco = dia do primeiro vencimento." />}
              </div>
            </fieldset>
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
