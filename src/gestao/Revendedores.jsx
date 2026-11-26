import { useCallback, useEffect, useMemo, useState } from 'react';
import { AtSign, Banknote, History, Pencil, ReceiptText } from 'lucide-react';
import { formatarData } from '../lib/datas.js';
import { formatarReais, reaisParaCentavos } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, Pagina, Selo } from '../ui/blocos.jsx';
import DataTable from '../ui/DataTable.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { BotaoNovaAtivacao, Convites, NovaAtivacao, PagamentoManual, TrocarEmail } from './Ativacoes.jsx';
import { chamar } from './api.js';

// Revendedores = usuários do sistema (os compradores). O Super Admin vê SÓ a assinatura (nome, plano, valor, validade, contato
// comercial, situação) e números/checklist agregados. Clientes finais, planos de serviço, mensagens e chaves nem existem nesta API.
const ROTULO = { ATIVO: 'Ativo', PENDENTE: 'Pendente', TEMPORARIO: 'Temporário', DESATIVADO: 'Desativado' };
const TOM = { ATIVO: 'sucesso', PENDENTE: 'alerta', TEMPORARIO: 'primario', DESATIVADO: 'perigo' };
const FILTROS = [{ id: '', rotulo: 'Todos' }, { id: 'ATIVO', rotulo: 'Ativos' }, { id: 'PENDENTE', rotulo: 'Pendentes' }, { id: 'TEMPORARIO', rotulo: 'Temporários' }, { id: 'DESATIVADO', rotulo: 'Desativados' }];
// Espelha as transições do servidor (que é quem decide); aqui só poupa cliques inválidos.
const PERMITIDAS = { PENDENTE: ['ATIVO', 'TEMPORARIO', 'DESATIVADO'], ATIVO: ['DESATIVADO'], TEMPORARIO: ['ATIVO', 'DESATIVADO'], DESATIVADO: ['ATIVO', 'TEMPORARIO'] };
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');
const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const Sim = ({ ok }) => (ok ? <Selo tom="sucesso">Sim</Selo> : <Selo>Não</Selo>);
const reais = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));

export default function Revendedores({ usuario }) {
  const avisar = useToast();
  const doisFatores = usuario?.doisFatores === true;
  const [contas, setContas] = useState(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState('');
  const [alvo, setAlvo] = useState(null);          // alterar situação
  const [editando, setEditando] = useState(null);  // editar assinatura
  const [historico, setHistorico] = useState(null); // { conta, itens }
  const [ativando, setAtivando] = useState(false);
  const [pagando, setPagando] = useState(null);
  const [trocandoEmail, setTrocandoEmail] = useState(null);
  const [versaoConvites, setVersaoConvites] = useState(0);
  const [para, setPara] = useState('');
  const [motivo, setMotivo] = useState('');
  const [fim, setFim] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [f, setF] = useState({});
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    const r = await chamar('GET', '/contas');
    if (r.status === 401) { window.dispatchEvent(new Event('sessao-expirada')); return; }
    if (r.ok) { setContas(r.dados.contas); setErro(''); } else setErro(r.dados.erro || 'Não foi possível carregar os revendedores.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  const linhas = useMemo(() => (contas ?? []).filter((c) => filtro === '' || c.status === filtro), [contas, filtro]);
  const zerar = () => { setMotivo(''); setSenha(''); setCodigo(''); setErroForm(''); };
  const abrirSituacao = (c) => { zerar(); setAlvo(c); setPara(''); setFim(''); };
  const abrirEdicao = (c) => {
    zerar();
    setEditando(c);
    setF({ planoNome: c.planoNome ?? '', valor: reais(c.valorCentavos), duracaoDias: c.duracaoDias ?? '', vencimento: c.venceEm ?? '', limite: c.limite ?? '', contatoWhatsapp: c.contatoWhatsapp ?? '', contatoEmail: c.contatoEmail ?? '' });
  };
  const abrirHistorico = async (c) => {
    const r = await chamar('GET', `/contas/${c.id}/historico`);
    if (r.ok) setHistorico({ conta: c, itens: r.dados.itens }); else avisar(r.dados.erro || 'Não foi possível carregar o histórico.', 'erro');
  };

  const confirmacao = { senha, ...(doisFatores && { codigo }) };

  const aplicarSituacao = async (e) => {
    e.preventDefault();
    if (salvando) return;
    setSalvando(true);
    setErroForm('');
    const corpo = { para, motivo, ...confirmacao, ...(para === 'TEMPORARIO' && fim ? { ate: new Date(`${fim}T23:59:59`).toISOString() } : {}) };
    const r = await chamar('POST', `/contas/${alvo.id}/status`, corpo);
    setSalvando(false);
    if (!r.ok) return setErroForm(r.dados.erro || 'Não foi possível alterar a situação.');
    avisar(`${alvo.nome}: agora ${ROTULO[para]}.`, 'sucesso');
    setAlvo(null);
    return carregar();
  };

  // Só vai o que mudou; campo apagado vira null (limpa). Valor e duração em branco também limpam.
  const montarMudancas = (c) => {
    const m = {};
    const txt = (v) => (String(v).trim() === '' ? null : String(v).trim());
    const num = (v) => (String(v).trim() === '' ? null : Number(v));
    if (txt(f.planoNome) !== c.planoNome) m.planoNome = txt(f.planoNome);
    const centavos = String(f.valor).trim() === '' ? null : reaisParaCentavos(f.valor);
    if (String(f.valor).trim() !== '' && centavos === null) return { erro: 'Informe o valor em reais, como 99,90.' };
    if (centavos !== c.valorCentavos) m.valorCentavos = centavos;
    if (num(f.duracaoDias) !== c.duracaoDias) m.duracaoDias = num(f.duracaoDias);
    if (txt(f.vencimento) !== c.venceEm) m.vencimento = txt(f.vencimento);
    if (num(f.limite) !== c.limite) m.limite = num(f.limite);
    if (txt(f.contatoWhatsapp) !== c.contatoWhatsapp && txt(f.contatoWhatsapp)?.replace(/\D/g, '') !== c.contatoWhatsapp?.replace(/\D/g, '')) m.contatoWhatsapp = txt(f.contatoWhatsapp);
    if (txt(f.contatoEmail)?.toLowerCase() !== c.contatoEmail) m.contatoEmail = txt(f.contatoEmail);
    return Object.keys(m).length === 0 ? { erro: 'Nada foi alterado.' } : { m };
  };

  const aplicarEdicao = async (e) => {
    e.preventDefault();
    if (salvando) return;
    const { m, erro: e1 } = montarMudancas(editando);
    if (e1) return setErroForm(e1);
    setSalvando(true);
    setErroForm('');
    const r = await chamar('POST', `/contas/${editando.id}/assinatura`, { ...m, motivo, ...confirmacao });
    setSalvando(false);
    if (!r.ok) return setErroForm(r.dados.erro || 'Não foi possível salvar a assinatura.');
    avisar(`${editando.nome}: assinatura atualizada.`, 'sucesso');
    setEditando(null);
    return carregar();
  };

  const colunas = [
    { id: 'nome', rotulo: 'Revendedor', valor: (c) => c.nome, render: (c) => <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{c.nome}</span>{c.usoProprio && <Selo tom="primario">meu negócio</Selo>}</div> },
    { id: 'contato', rotulo: 'Contato', valor: (c) => `${c.contatoWhatsapp ?? ''} ${c.contatoEmail ?? ''}`, render: (c) => (c.contatoWhatsapp || c.contatoEmail ? <div className="text-xs"><div>{c.contatoWhatsapp ?? ''}</div><div className="text-fg-muted">{c.contatoEmail ?? ''}</div></div> : <span className="text-fg-subtle">—</span>) },
    { id: 'plano', rotulo: 'Plano', valor: (c) => c.planoNome, render: (c) => c.planoNome ?? <span className="text-fg-subtle">—</span> },
    { id: 'valor', rotulo: 'Valor', valor: (c) => c.valorCentavos ?? 0, render: (c) => (c.valorCentavos === null ? <span className="text-fg-subtle">—</span> : `${formatarReais(c.valorCentavos)}${c.duracaoDias ? ` / ${c.duracaoDias} dias` : ''}`), alinhar: 'right' },
    { id: 'vence', rotulo: 'Vencimento', valor: (c) => c.venceEm, render: (c) => (c.venceEm ? formatarData(c.venceEm) : <span className="text-fg-subtle">—</span>) },
    { id: 'situacao', rotulo: 'Situação', valor: (c) => c.status, render: (c) => <div className="flex flex-wrap items-center gap-2"><Selo tom={TOM[c.status]}>{ROTULO[c.status]}</Selo>{c.temporarioAte && <span className="text-xs text-fg-muted">até {fmt(c.temporarioAte)}</span>}</div> },
    { id: 'uso', rotulo: 'Em uso', valor: (c) => c.clientesEmUso, render: (c) => `${c.clientesEmUso} / ${c.limite ?? '—'}`, alinhar: 'right' },
    { id: 'whatsapp', rotulo: 'WhatsApp', valor: (c) => (c.whatsappConectado ? 1 : 0), render: (c) => <Sim ok={c.whatsappConectado} /> },
    { id: 'pagamento', rotulo: 'Pagamento', valor: (c) => (c.pagamentoConfigurado ? 1 : 0), render: (c) => <Sim ok={c.pagamentoConfigurado} /> },
    { id: 'desde', rotulo: 'Desde', valor: (c) => c.criadaEm, render: (c) => fmt(c.criadaEm), oculta: true },
    { id: 'origem', rotulo: 'Origem', valor: (c) => c.origem, render: (c) => c.origem, oculta: true },
  ];

  const camposConfirmacao = (
    <>
      <Campo id="rev-motivo" rotulo="Motivo (fica registrado)" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={160} placeholder="Ex.: pagou direto no Pix" />
      <Campo id="rev-senha" rotulo="Sua senha (confirmação)" type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" />
      {doisFatores && <Campo id="rev-codigo" rotulo="Código do aplicativo" value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" maxLength={6} autoComplete="one-time-code" />}
    </>
  );
  const confirmacaoPronta = motivo.trim().length >= 3 && senha && (!doisFatores || codigo.length === 6);
  const mudar = (campo) => (e) => setF((a) => ({ ...a, [campo]: e.target.value }));

  return (
    <Pagina titulo="Revendedores" descricao="Quem usa o sistema: assinatura, situação e uso. Você não vê clientes, planos de serviço, mensagens nem chaves deles." acoes={<BotaoNovaAtivacao aoClicar={() => setAtivando(true)} />}>
      <div role="tablist" aria-label="Situação" className="inline-flex flex-wrap rounded-lg border border-line bg-surface p-0.5">
        {FILTROS.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={filtro === x.id} onClick={() => setFiltro(x.id)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${filtro === x.id ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:text-fg'}`}>{x.rotulo}{contas && x.id !== '' ? ` (${contas.filter((c) => c.status === x.id).length})` : ''}</button>
        ))}
      </div>
      <DataTable
        colunas={colunas} linhas={linhas} chave={(c) => c.id} carregando={contas === null && !erro} erro={erro} descricao="Lista de revendedores" prefsId="revendedores-v2"
        textoBusca={(c) => `${c.nome} ${ROTULO[c.status]} ${c.planoNome ?? ''} ${c.contatoEmail ?? ''} ${c.contatoWhatsapp ?? ''}`}
        vazio={{ titulo: 'Nenhum revendedor aqui', texto: filtro ? 'Nenhum revendedor com essa situação.' : 'Quando alguém se cadastrar ou comprar um plano, aparece aqui.' }}
        acoes={(c) => (
          <>
            <Botao variante="fantasma" aria-label={`Histórico de ${c.nome}`} title="Histórico" onClick={() => abrirHistorico(c)}><History className="h-4 w-4" aria-hidden="true" /></Botao>
            <Botao variante="fantasma" aria-label={`Pagamento manual de ${c.nome}`} title="Registrar pagamento manual" onClick={() => setPagando(c)}><Banknote className="h-4 w-4" aria-hidden="true" /></Botao>
            <Botao variante="fantasma" aria-label={`Trocar e-mail de ${c.nome}`} title="Trocar e-mail de acesso" onClick={() => setTrocandoEmail(c)}><AtSign className="h-4 w-4" aria-hidden="true" /></Botao>
            <Botao variante="neutro" onClick={() => abrirEdicao(c)} title="Editar assinatura"><ReceiptText className="h-4 w-4" aria-hidden="true" /><span className="hidden xl:inline">Assinatura</span></Botao>
            {c.usoProprio ? <span className="text-xs text-fg-subtle">sempre ativa</span> : <Botao variante="neutro" onClick={() => abrirSituacao(c)} title="Alterar a situação"><Pencil className="h-4 w-4" aria-hidden="true" /><span className="hidden xl:inline">Situação</span></Botao>}
          </>
        )}
      />

      <Convites doisFatores={doisFatores} versao={versaoConvites} />
      {ativando && <NovaAtivacao doisFatores={doisFatores} aoFechar={() => setAtivando(false)} aoCriar={() => { setAtivando(false); setVersaoConvites((n) => n + 1); }} />}
      {pagando && <PagamentoManual conta={pagando} doisFatores={doisFatores} aoFechar={() => setPagando(null)} aoRegistrar={() => { setPagando(null); carregar(); }} />}
      {trocandoEmail && <TrocarEmail conta={trocandoEmail} doisFatores={doisFatores} aoFechar={() => setTrocandoEmail(null)} aoPedir={() => setTrocandoEmail(null)} />}

      {alvo && (
        <Modal titulo={`Alterar situação: ${alvo.nome}`} descricao={`Agora: ${ROTULO[alvo.status]}. A mudança fica registrada com o motivo.`} aoFechar={() => setAlvo(null)}
          rodape={<><Botao variante="neutro" onClick={() => setAlvo(null)}>Cancelar</Botao><Botao type="submit" form="form-situacao" carregando={salvando} disabled={!para || !confirmacaoPronta || (para === 'TEMPORARIO' && !fim)}>Aplicar</Botao></>}>
          <form id="form-situacao" onSubmit={aplicarSituacao} className="space-y-4">
            <div>
              <label htmlFor="rev-para" className="mb-1.5 block text-sm font-medium text-fg">Nova situação</label>
              <select id="rev-para" value={para} onChange={(e) => setPara(e.target.value)} data-foco-inicial className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <option value="">Escolha…</option>
                {(PERMITIDAS[alvo.status] ?? []).map((s) => <option key={s} value={s}>{ROTULO[s]}</option>)}
              </select>
            </div>
            {para === 'TEMPORARIO' && <Campo id="rev-fim" rotulo="Acesso temporário até" type="date" value={fim} onChange={(e) => setFim(e.target.value)} />}
            {camposConfirmacao}
            {erroForm && <Aviso tom="erro">{erroForm}</Aviso>}
          </form>
        </Modal>
      )}

      {editando && (
        <Modal titulo={`Assinatura: ${editando.nome}`} descricao="Plano, valor, validade, limite e contato comercial. Cada mudança fica registrada com o motivo." aoFechar={() => setEditando(null)} largura="max-w-2xl"
          rodape={<><Botao variante="neutro" onClick={() => setEditando(null)}>Cancelar</Botao><Botao type="submit" form="form-assinatura" carregando={salvando} disabled={!confirmacaoPronta}>Salvar</Botao></>}>
          <form id="form-assinatura" onSubmit={aplicarEdicao} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="as-plano" rotulo="Plano" value={f.planoNome} onChange={mudar('planoNome')} maxLength={60} placeholder="Ex.: Profissional" data-foco-inicial />
              <Campo id="as-valor" rotulo="Valor (R$)" value={f.valor} onChange={mudar('valor')} inputMode="decimal" placeholder="99,90" />
              <Campo id="as-duracao" rotulo="Duração (dias)" type="number" min="1" max="3650" value={f.duracaoDias} onChange={mudar('duracaoDias')} />
              <Campo id="as-venc" rotulo="Vencimento" type="date" value={f.vencimento} onChange={mudar('vencimento')} />
              <Campo id="as-limite" rotulo="Limite de clientes" type="number" min="0" value={f.limite} onChange={mudar('limite')} ajuda={`Em uso: ${editando.clientesEmUso}. Em branco = sem limite.`} />
              <span aria-hidden="true" />
              <Campo id="as-zap" rotulo="WhatsApp de contato" value={f.contatoWhatsapp} onChange={mudar('contatoWhatsapp')} placeholder="(11) 91234-5678" />
              <Campo id="as-email" rotulo="E-mail de contato" type="email" value={f.contatoEmail} onChange={mudar('contatoEmail')} />
            </div>
            {camposConfirmacao}
            {erroForm && <Aviso tom="erro">{erroForm}</Aviso>}
          </form>
        </Modal>
      )}

      {historico && (
        <Modal titulo={`Histórico: ${historico.conta.nome}`} descricao="Ações do Super Admin e do sistema sobre esta conta." aoFechar={() => setHistorico(null)} rodape={<Botao variante="neutro" onClick={() => setHistorico(null)}>Fechar</Botao>}>
          {historico.itens.length === 0 ? <p className="text-sm text-fg-muted">Nenhuma ação registrada ainda.</p> : (
            <ol className="space-y-2">
              {historico.itens.map((h) => (
                <li key={`${h.em}-${h.acao}-${h.detalhe}`} className="rounded-xl border border-line px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium text-fg">{h.acao.replaceAll('_', ' ')}</span><span className="text-xs text-fg-subtle">{quando(h.em)} · {h.ator === 'sistema' ? 'sistema' : 'você'}</span></div>
                  <p className="mt-0.5 text-fg-muted">{h.detalhe}</p>
                </li>
              ))}
            </ol>
          )}
        </Modal>
      )}
    </Pagina>
  );
}
