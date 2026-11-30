import { useCallback, useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Selo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { alternar, alternarTodos, novaOperacao, rotuloEstadoGrupo } from './clientes-servicos.js';
import { avisarNotificacoes } from './notificacoes-evento.js';

const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const MOTIVOS = {
  NAO_ATIVO: 'Serviço não ativo', SEM_VENCIMENTO: 'Sem vencimento a cobrar', CICLO_PAGO: 'Ciclo já pago', REVISAO_MANUAL: 'Cobrança em revisão manual', JA_AGRUPADA: 'Já está em uma cobrança agrupada em aberto',
};
const CICLO = { PENDENTE: ['Cobrança pendente', 'alerta'], SEM_COBRANCA: ['A cobrar', 'primario'], PAGO: ['Ciclo pago', 'sucesso'], REVISAO_MANUAL: ['Em revisão', 'perigo'] };

// Cobrança AGRUPADA: escolhe vários serviços do mesmo cliente e cobra juntos (uma mensagem, um total).
// O TOTAL e os valores vêm sempre do servidor (/previa); aqui só se escolhe QUAIS serviços. Cada serviço mantém o seu vencimento.
// A mensagem sai pelo envio de WhatsApp que já existe (mesmas guardas). Não há link de pagamento único: ele depende da integração do banco.
export default function CobrancaAgrupada({ cliente, aoFechar, aoEnviado }) {
  const avisar = useToast();
  const [servicos, setServicos] = useState(null);
  const [selecionados, setSelecionados] = useState([]);
  const [previa, setPrevia] = useState(null);
  const [texto, setTexto] = useState('');
  const editado = useRef(false); // o usuário mexeu no texto? (mudar a seleção gera o texto de novo)
  const [envio, setEnvio] = useState(null); // prévia da mensagem (bloqueios do WhatsApp, destino, notificações)
  const [confirmo, setConfirmo] = useState(false);
  const [grupo, setGrupo] = useState(null); // criado: a seleção fica travada e um novo envio reaproveita o mesmo grupo
  const [grupos, setGrupos] = useState([]);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const operacao = useRef(novaOperacao());
  const trava = useRef(false);
  const sequencia = useRef(0);

  const carregarGrupos = useCallback(async () => {
    const { ok, dados } = await chamarApi(`/api/clientes/${cliente.id}/cobrancas-agrupadas`);
    if (ok) setGrupos(dados.grupos);
  }, [cliente.id]);

  useEffect(() => {
    let vivo = true;
    chamarApi(`/api/clientes/${cliente.id}/cobranca-agrupada/servicos`).then(({ ok, dados }) => {
      if (!vivo) return;
      if (ok) setServicos(dados.servicos); else setErro(dados?.erro || 'Não foi possível carregar os serviços.');
    });
    chamarApi(`/api/clientes/${cliente.id}/mensagens/previa`, { metodo: 'POST', corpo: { finalidade: 'cobranca_manual' } }).then(({ ok, dados }) => { if (vivo && ok) setEnvio(dados); });
    chamarApi(`/api/clientes/${cliente.id}/cobrancas-agrupadas`).then(({ ok, dados }) => { if (vivo && ok) setGrupos(dados.grupos); });
    return () => { vivo = false; };
  }, [cliente.id]);

  // Cada mudança na seleção pede ao servidor o total e o texto reais; resposta antiga nunca sobrescreve a mais nova.
  useEffect(() => {
    if (selecionados.length === 0) return undefined;
    const minha = ++sequencia.current;
    chamarApi(`/api/clientes/${cliente.id}/cobranca-agrupada/previa`, { metodo: 'POST', corpo: { contratacaoIds: selecionados } }).then(({ ok, dados }) => {
      if (minha !== sequencia.current) return;
      if (!ok) { setPrevia(null); setErro(dados?.erro || 'Não foi possível calcular a cobrança.'); return; }
      setErro('');
      setPrevia(dados);
      if (!editado.current) setTexto(dados.texto);
    });
    return () => { sequencia.current += 1; };
  }, [selecionados, cliente.id]);

  const escolher = (fn) => { if (grupo) return; editado.current = false; setSelecionados(fn); setTexto(''); setPrevia(null); };
  const bloqueios = envio?.bloqueios ?? [];
  const precisaConfirmar = envio && envio.notificacoes === false;
  const pronto = previa?.pronto && texto.trim() !== '' && bloqueios.length === 0 && (!precisaConfirmar || confirmo);

  const enviar = async () => {
    if (trava.current || !pronto) return;
    trava.current = true;
    setEnviando(true);
    setErro('');
    let g = grupo;
    if (!g) {
      const c = await chamarApi(`/api/clientes/${cliente.id}/cobranca-agrupada`, { metodo: 'POST', corpo: { contratacaoIds: selecionados, operacao: operacao.current } });
      if (!c.ok) { trava.current = false; setEnviando(false); return setErro(c.dados?.erro || 'Não foi possível criar a cobrança.'); }
      g = c.dados.grupo;
      setGrupo(g);
      carregarGrupos();
    }
    const m = await chamarApi(`/api/clientes/${cliente.id}/mensagens`, { metodo: 'POST', corpo: { finalidade: 'cobranca_manual', texto, comImagem: false, ...(confirmo && { confirmarSemNotificacao: true }) } });
    trava.current = false;
    setEnviando(false);
    if (!m.ok) return setErro(`A cobrança de ${formatarReais(g.totalCentavos)} foi criada, mas a mensagem não saiu: ${m.dados?.erro || 'tente de novo.'} Você pode tentar enviar novamente: a cobrança não será duplicada.`);
    avisarNotificacoes();
    avisar(`Cobrança de ${formatarReais(g.totalCentavos)} criada e enviada.`, 'sucesso');
    return aoEnviado?.(g);
  };

  const elegiveis = (servicos ?? []).filter((s) => s.elegivel);
  const todos = elegiveis.length > 0 && elegiveis.every((s) => selecionados.includes(s.contratacaoId));
  const itens = previa?.itens ?? [];

  return (
    <Modal
      titulo={`Cobrar serviços de ${cliente.nome}`} descricao="Escolha quais serviços entram na cobrança. Cada serviço mantém o próprio valor e vencimento." aoFechar={aoFechar} largura="max-w-2xl"
      rodape={(
        <>
          <Botao variante="neutro" onClick={aoFechar}>Fechar</Botao>
          <Botao carregando={enviando} disabled={!pronto || enviando} onClick={enviar}><Send className="h-4 w-4" aria-hidden="true" />{grupo ? 'Tentar enviar de novo' : 'Criar cobrança e enviar'}</Botao>
        </>
      )}
    >
      <div className="space-y-5">
        {servicos === null && !erro && <p className="text-sm text-fg-muted" role="status">Carregando…</p>}
        {servicos && servicos.length === 0 && <Aviso tom="alerta">Este cliente não tem serviços para cobrar.</Aviso>}
        {servicos && servicos.length > 0 && (
          <fieldset disabled={Boolean(grupo)}>
            <legend className="mb-2 text-sm font-medium text-fg">Selecione os serviços que deseja cobrar</legend>
            {elegiveis.length > 1 && (
              <label className="mb-2 flex items-center gap-2 text-sm text-fg">
                <input type="checkbox" checked={todos} onChange={() => escolher((s) => alternarTodos(s, servicos))} className="h-4 w-4 accent-[rgb(var(--primary))]" />
                Todos os serviços elegíveis ({elegiveis.length})
              </label>
            )}
            <ul className="divide-y divide-line rounded-xl border border-line">
              {servicos.map((s) => {
                const [rotulo, tom] = CICLO[s.situacaoCiclo] ?? [null, 'neutro'];
                return (
                  <li key={s.contratacaoId} className={`flex flex-wrap items-center gap-3 px-4 py-3 text-sm ${s.elegivel ? '' : 'opacity-60'}`}>
                    <input id={`ag-${s.contratacaoId}`} type="checkbox" disabled={!s.elegivel} checked={selecionados.includes(s.contratacaoId)} onChange={() => escolher((a) => alternar(a, s.contratacaoId))} className="h-4 w-4 accent-[rgb(var(--primary))]" />
                    <label htmlFor={`ag-${s.contratacaoId}`} className="min-w-0 flex-1">
                      <span className="font-medium text-fg">{s.nomeServico}</span>
                      <span className="block text-xs text-fg-muted">{s.vencimento ? `Vence em ${formatarData(s.vencimento)}` : 'Sem vencimento'}{!s.elegivel && s.motivo ? ` · ${MOTIVOS[s.motivo]}` : ''}</span>
                    </label>
                    {rotulo && s.status === 'ATIVA' && <Selo tom={tom}>{rotulo}</Selo>}
                    <span className="font-medium text-fg">{s.valorCentavos === undefined ? '—' : formatarReais(s.valorCentavos)}</span>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}

        {itens.length > 0 && (
          <section aria-label="Resumo da cobrança" className="rounded-xl border border-line bg-surface-2 p-4 text-sm">
            <ul className="space-y-1">
              {itens.map((i) => <li key={i.contratacaoId} className="flex justify-between gap-3"><span>Serviço {i.nomeServico} <span className="text-fg-muted">(vence em {formatarData(i.vencimento)})</span></span><span className="font-medium">{formatarReais(i.valorCentavos)}</span></li>)}
            </ul>
            <p className="mt-3 flex justify-between border-t border-line pt-3 text-base font-semibold text-fg"><span>Total da cobrança</span><span>{formatarReais(previa.totalCentavos)}</span></p>
            <p className="mt-1 text-xs text-fg-subtle">Valores e total calculados pelo servidor com os dados reais. Os vencimentos de cada serviço não mudam.</p>
          </section>
        )}

        {(previa?.inelegiveis ?? []).map((i) => <Aviso key={i.contratacaoId} tom="alerta">{i.nomeServico}: {i.erro}</Aviso>)}
        {(previa?.avisos ?? []).map((a) => <Aviso key={a.codigo} tom="alerta">{a.erro}</Aviso>)}

        {previa?.texto !== undefined && itens.length > 0 && (
          <div>
            <label htmlFor="ag-texto" className="mb-1.5 block text-sm font-medium text-fg">Mensagem para {envio?.destino ?? 'o WhatsApp do cadastro'}</label>
            <textarea id="ag-texto" rows={9} value={texto} onChange={(e) => { setTexto(e.target.value); editado.current = true; }} className={CLASSE} />
            <p className="mt-1 text-xs text-fg-subtle">{texto.length} caracteres. O texto precisa citar o nome da empresa. Sai pelo WhatsApp da empresa, com as mesmas proteções dos outros envios.</p>
          </div>
        )}

        {bloqueios.map((b) => <Aviso key={b.codigo} tom="erro">{b.erro}</Aviso>)}
        {precisaConfirmar && bloqueios.length === 0 && (
          <label className="flex items-start gap-2 text-sm text-fg"><input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--primary))]" />Este cliente está com notificações desligadas. Confirmo que quero enviar mesmo assim.</label>
        )}
        {grupo && <Aviso tom="info">Cobrança nº {grupo.id} criada ({formatarReais(grupo.totalCentavos)}). A seleção ficou travada para não duplicar.</Aviso>}
        {erro && <Aviso tom="erro">{erro}</Aviso>}

        {grupos.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-medium text-fg-muted hover:text-fg">Cobranças agrupadas anteriores ({grupos.length})</summary>
            <ul className="mt-3 space-y-3">
              {grupos.map((g) => {
                const e = rotuloEstadoGrupo(g.estado);
                return (
                  <li key={g.id} className="rounded-xl border border-line p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-fg">Cobrança nº {g.id} · {formatarReais(g.totalCentavos)}</span><Selo tom={e.tom}>{e.texto}</Selo></div>
                    <p className="text-xs text-fg-subtle">Criada em {new Date(g.criadaEm).toLocaleDateString('pt-BR')} · vencimento mais próximo {formatarData(g.vencimento)}{g.linkPagamento ? '' : ' · sem link de pagamento único'}</p>
                    <ul className="mt-2 space-y-0.5 text-fg-muted">{g.itens.map((i) => <li key={i.cobrancaId} className="flex justify-between gap-3"><span>{i.nomeServico} · vence {formatarData(i.vencimento)}</span><span>{formatarReais(i.valorCentavos)} · {rotuloEstadoGrupo(i.estado === 'PAGA' ? 'PAGA' : i.estado === 'CANCELADA' ? 'CANCELADA' : 'PENDENTE').texto}</span></li>)}</ul>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
    </Modal>
  );
}
