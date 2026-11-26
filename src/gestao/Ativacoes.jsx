import { useCallback, useEffect, useState } from 'react';
import { Mail, Plus, RotateCw, X } from 'lucide-react';
import { formatarData } from '../lib/datas.js';
import { formatarReais, reaisParaCentavos } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, Cartao, Selo } from '../ui/blocos.jsx';
import Modal from '../ui/Modal.jsx';
import { useToast } from '../ui/toast.js';
import { chamar } from './api.js';

// Venda direta (T20): nova ativação por convite, convites pendentes, pagamento manual e troca de e-mail de login. Tudo pede motivo,
// senha e (se ligado) código 2FA. O Super Admin NUNCA vê nem define a senha do comprador: o comprador a escolhe pelo link.
const ESTADO = { PENDENTE: ['Pendente', 'alerta'], USADO: ['Usado', 'sucesso'], CANCELADO: ['Cancelado', 'neutro'], EXPIRADO: ['Expirado', 'perigo'] };
const novaChave = (prefixo) => `${prefixo}-${crypto.randomUUID()}`;

// Motivo + senha + código: o mesmo bloco em todas as ações.
function Confirmacao({ valores, mudar, doisFatores }) {
  return (
    <>
      <Campo id="at-motivo" rotulo="Motivo (fica registrado)" value={valores.motivo} onChange={(e) => mudar({ motivo: e.target.value })} maxLength={160} placeholder="Ex.: pagou direto no Pix" />
      <Campo id="at-senha" rotulo="Sua senha (confirmação)" type="password" value={valores.senha} onChange={(e) => mudar({ senha: e.target.value })} autoComplete="current-password" />
      {doisFatores && <Campo id="at-codigo" rotulo="Código do aplicativo" value={valores.codigo} onChange={(e) => mudar({ codigo: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" maxLength={6} autoComplete="one-time-code" />}
    </>
  );
}
const pronta = (v, doisFatores) => v.motivo.trim().length >= 3 && v.senha && (!doisFatores || v.codigo.length === 6);
const confirmacao = (v, doisFatores) => ({ motivo: v.motivo, senha: v.senha, ...(doisFatores && { codigo: v.codigo }) });

export function NovaAtivacao({ doisFatores, aoFechar, aoCriar }) {
  const avisar = useToast();
  const [chave] = useState(() => novaChave('venda'));
  const [v, setV] = useState({ motivo: '', senha: '', codigo: '' });
  const [f, setF] = useState({ nome: '', email: '', planoNome: '', valor: '', duracao: '30', vencimento: '', limite: '', comPagamento: false, pgValor: '', pgData: '', pgDias: '' });
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const mudar = (campo) => (e) => setF((a) => ({ ...a, [campo]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const enviar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    const valor = f.valor.trim() === '' ? null : reaisParaCentavos(f.valor);
    const pg = f.pgValor.trim() === '' ? null : reaisParaCentavos(f.pgValor);
    if (f.valor.trim() !== '' && valor === null) return setErro('Informe o valor do plano em reais, como 99,90.');
    if (f.comPagamento && pg === null) return setErro('Informe o valor do pagamento recebido, como 99,90.');
    const plano = {
      ...(f.planoNome.trim() && { planoNome: f.planoNome.trim() }), ...(valor !== null && { valorCentavos: valor }), ...(f.duracao && { duracaoDias: Number(f.duracao) }),
      ...(f.vencimento && { vencimento: f.vencimento }), ...(f.limite !== '' && { limite: Number(f.limite) }),
    };
    const pagamento = f.comPagamento ? { valorCentavos: pg, ...(f.pgData && { recebidoEm: f.pgData }), ...(f.pgDias && { referenciaDias: Number(f.pgDias) }) } : undefined;
    setSalvando(true);
    setErro('');
    const r = await chamar('POST', '/ativacoes', { chave, nome: f.nome, email: f.email, plano, ...(pagamento && { pagamento }), ...confirmacao(v, doisFatores) });
    setSalvando(false);
    if (!r.ok) return setErro(r.dados.erro || 'Não foi possível criar a ativação.');
    avisar(r.dados.repetido ? 'Esta ativação já existia: nada foi duplicado.' : 'Convite criado e enviado por e-mail.', 'sucesso');
    return aoCriar();
  };

  return (
    <Modal titulo="Nova ativação (venda direta)" descricao="O comprador recebe um link para escolher a própria senha. Você não vê nem define a senha dele." aoFechar={aoFechar} largura="max-w-2xl"
      rodape={<><Botao variante="neutro" onClick={aoFechar}>Cancelar</Botao><Botao type="submit" form="form-ativacao" carregando={salvando} disabled={!f.nome.trim() || !f.email.trim() || !pronta(v, doisFatores)}>Criar e enviar convite</Botao></>}>
      <form id="form-ativacao" onSubmit={enviar} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo id="at-nome" rotulo="Nome do comprador" value={f.nome} onChange={mudar('nome')} maxLength={100} data-foco-inicial />
          <Campo id="at-email" rotulo="E-mail (será o de acesso)" type="email" value={f.email} onChange={mudar('email')} />
          <Campo id="at-plano" rotulo="Plano" value={f.planoNome} onChange={mudar('planoNome')} maxLength={60} placeholder="Ex.: Profissional" />
          <Campo id="at-valor" rotulo="Valor (R$)" value={f.valor} onChange={mudar('valor')} inputMode="decimal" placeholder="99,90" />
          <Campo id="at-duracao" rotulo="Duração (dias)" type="number" min="1" max="3650" value={f.duracao} onChange={mudar('duracao')} />
          <Campo id="at-venc" rotulo="Vencimento" type="date" value={f.vencimento} onChange={mudar('vencimento')} ajuda="Em branco: calculado pelo pagamento." />
          <Campo id="at-limite" rotulo="Limite de clientes" type="number" min="0" value={f.limite} onChange={mudar('limite')} ajuda="Em branco = sem limite." />
        </div>
        <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" checked={f.comPagamento} onChange={mudar('comPagamento')} className="h-4 w-4 accent-[rgb(var(--primary))]" />Registrar o pagamento recebido por fora (faturamento manual)</label>
        {f.comPagamento && (
          <div className="grid gap-4 rounded-xl border border-line p-4 sm:grid-cols-3">
            <Campo id="at-pgvalor" rotulo="Valor recebido (R$)" value={f.pgValor} onChange={mudar('pgValor')} inputMode="decimal" />
            <Campo id="at-pgdata" rotulo="Recebido em" type="date" value={f.pgData} onChange={mudar('pgData')} ajuda="Em branco = hoje." />
            <Campo id="at-pgdias" rotulo="Cobre (dias)" type="number" min="1" value={f.pgDias} onChange={mudar('pgDias')} ajuda="Em branco = duração do plano." />
          </div>
        )}
        <Confirmacao valores={v} mudar={(p) => setV((a) => ({ ...a, ...p }))} doisFatores={doisFatores} />
        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </form>
    </Modal>
  );
}

export function PagamentoManual({ conta, doisFatores, aoFechar, aoRegistrar }) {
  const avisar = useToast();
  const [chave] = useState(() => novaChave('pag'));
  const [v, setV] = useState({ motivo: '', senha: '', codigo: '' });
  const [f, setF] = useState({ valor: conta.valorCentavos !== null ? (conta.valorCentavos / 100).toFixed(2).replace('.', ',') : '', dias: conta.duracaoDias ?? '', data: '', ativar: conta.status === 'DESATIVADO' });
  const [historico, setHistorico] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const mudar = (campo) => (e) => setF((a) => ({ ...a, [campo]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  useEffect(() => { chamar('GET', `/contas/${conta.id}/pagamentos`).then((r) => { if (r.ok) setHistorico(r.dados.pagamentos); }); }, [conta.id]);

  const enviar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    const valor = reaisParaCentavos(f.valor);
    if (valor === null) return setErro('Informe o valor recebido em reais, como 99,90.');
    setSalvando(true);
    setErro('');
    const r = await chamar('POST', `/contas/${conta.id}/pagamentos`, { chave, valorCentavos: valor, ...(f.dias && { referenciaDias: Number(f.dias) }), ...(f.data && { recebidoEm: f.data }), ...(conta.status === 'DESATIVADO' && { ativar: f.ativar }), ...confirmacao(v, doisFatores) });
    setSalvando(false);
    if (!r.ok) return setErro(r.dados.erro || 'Não foi possível registrar o pagamento.');
    avisar(r.dados.repetido ? 'Pagamento já registrado: nada foi duplicado.' : `Pagamento registrado${r.dados.venceEm ? `. Novo vencimento: ${formatarData(r.dados.venceEm)}` : ''}${r.dados.reativada ? ' (conta reativada)' : ''}.`, 'sucesso');
    return aoRegistrar();
  };

  return (
    <Modal titulo={`Pagamento manual: ${conta.nome}`} descricao="Registra um pagamento recebido por fora e estende o vencimento. Repetir o envio não cobra duas vezes." aoFechar={aoFechar} largura="max-w-xl"
      rodape={<><Botao variante="neutro" onClick={aoFechar}>Cancelar</Botao><Botao type="submit" form="form-pagamento" carregando={salvando} disabled={!f.valor.trim() || !pronta(v, doisFatores)}>Registrar</Botao></>}>
      <form id="form-pagamento" onSubmit={enviar} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Campo id="pg-valor" rotulo="Valor recebido (R$)" value={f.valor} onChange={mudar('valor')} inputMode="decimal" data-foco-inicial />
          <Campo id="pg-dias" rotulo="Cobre (dias)" type="number" min="1" value={f.dias} onChange={mudar('dias')} ajuda="Em branco = duração do plano." />
          <Campo id="pg-data" rotulo="Recebido em" type="date" value={f.data} onChange={mudar('data')} ajuda="Em branco = hoje." />
        </div>
        {conta.status === 'DESATIVADO' && <label className="flex items-center gap-2 text-sm text-fg"><input type="checkbox" checked={f.ativar} onChange={mudar('ativar')} className="h-4 w-4 accent-[rgb(var(--primary))]" />Reativar a conta junto com o pagamento</label>}
        <Confirmacao valores={v} mudar={(p) => setV((a) => ({ ...a, ...p }))} doisFatores={doisFatores} />
        {erro && <Aviso tom="erro">{erro}</Aviso>}
        {historico && historico.length > 0 && (
          <div>
            <p className="mb-1 text-sm font-medium text-fg">Pagamentos anteriores</p>
            <ul className="divide-y divide-line text-sm">{historico.slice(0, 5).map((p) => <li key={p.id} className="flex justify-between py-1.5"><span>{formatarData(p.recebidoEm)} · {formatarReais(p.valorCentavos)}{p.referenciaDias ? ` · ${p.referenciaDias} dias` : ''}</span><span className="text-fg-subtle">{p.motivo}</span></li>)}</ul>
          </div>
        )}
      </form>
    </Modal>
  );
}

export function TrocarEmail({ conta, doisFatores, aoFechar, aoPedir }) {
  const avisar = useToast();
  const [v, setV] = useState({ motivo: '', senha: '', codigo: '' });
  const [novo, setNovo] = useState('');
  const [trocas, setTrocas] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { chamar('GET', `/contas/${conta.id}/trocas-email`).then((r) => { if (r.ok) setTrocas(r.dados.trocas); }); }, [conta.id]);
  const enviar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    setSalvando(true);
    setErro('');
    const r = await chamar('POST', `/contas/${conta.id}/trocar-email`, { novoEmail: novo, ...confirmacao(v, doisFatores) });
    setSalvando(false);
    if (!r.ok) return setErro(r.dados.erro || 'Não foi possível pedir a troca.');
    avisar('Troca pedida. Em instantes o e-mail é trocado e os dois endereços são avisados.', 'sucesso');
    return aoPedir();
  };
  const pendente = trocas?.some((t) => t.estado === 'PENDENTE');
  return (
    <Modal titulo={`Trocar e-mail de acesso: ${conta.nome}`} descricao="Você pede a troca; o sistema aplica, encerra as sessões e avisa o e-mail antigo e o novo. Você não vê o e-mail atual." aoFechar={aoFechar} largura="max-w-lg"
      rodape={<><Botao variante="neutro" onClick={aoFechar}>Cancelar</Botao><Botao type="submit" form="form-troca" carregando={salvando} disabled={!novo.trim() || pendente || !pronta(v, doisFatores)}>Pedir troca</Botao></>}>
      <form id="form-troca" onSubmit={enviar} className="space-y-4">
        {pendente && <Aviso tom="alerta">Já existe uma troca em andamento para esta conta.</Aviso>}
        <Campo id="te-novo" rotulo="Novo e-mail" type="email" value={novo} onChange={(e) => setNovo(e.target.value)} data-foco-inicial />
        <Confirmacao valores={v} mudar={(p) => setV((a) => ({ ...a, ...p }))} doisFatores={doisFatores} />
        {erro && <Aviso tom="erro">{erro}</Aviso>}
        {trocas && trocas.length > 0 && <ul className="text-xs text-fg-muted">{trocas.map((t) => <li key={t.id}>{new Date(t.criadaEm).toLocaleString('pt-BR')} · {t.estado === 'PENDENTE' ? 'pendente' : t.estado === 'APLICADA' ? 'aplicada' : `falhou (${t.falha})`}</li>)}</ul>}
      </form>
    </Modal>
  );
}

// Convites: o que foi enviado e o que ainda aguarda o comprador. Reenviar troca o link (o antigo deixa de valer).
export function Convites({ doisFatores, versao }) {
  const avisar = useToast();
  const [lista, setLista] = useState(null);
  const [acao, setAcao] = useState(null); // { tipo: 'reenviar' | 'cancelar', convite }
  const [v, setV] = useState({ motivo: '', senha: '', codigo: '' });
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const carregar = useCallback(async () => { const r = await chamar('GET', '/ativacoes'); if (r.ok) setLista(r.dados.convites); }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial e quando a lista muda
  useEffect(() => { carregar(); }, [carregar, versao]);

  const confirmar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    setSalvando(true);
    setErro('');
    const r = await chamar('POST', `/ativacoes/${acao.convite.id}/${acao.tipo}`, confirmacao(v, doisFatores));
    setSalvando(false);
    if (!r.ok) return setErro(r.dados.erro || 'Não foi possível concluir.');
    avisar(acao.tipo === 'reenviar' ? 'Novo link enviado.' : 'Convite cancelado.', 'sucesso');
    setAcao(null);
    return carregar();
  };
  const abrir = (tipo, convite) => { setV({ motivo: '', senha: '', codigo: '' }); setErro(''); setAcao({ tipo, convite }); };

  if (!lista || lista.length === 0) return null;
  return (
    <Cartao titulo="Convites de ativação" descricao="Compradores que receberam o link para escolher a senha.">
      <ul className="divide-y divide-line text-sm">
        {lista.map((c) => {
          const [rotulo, tom] = ESTADO[c.estado] ?? [c.estado, 'neutro'];
          return (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2"><span className="font-medium text-fg">{c.nome}</span><Selo tom={tom}>{rotulo}</Selo>{c.planoNome && <span className="text-fg-muted">{c.planoNome}{c.valorCentavos !== null ? ` · ${formatarReais(c.valorCentavos)}` : ''}</span>}</p>
                <p className="text-xs text-fg-subtle"><Mail className="mr-1 inline h-3 w-3" aria-hidden="true" />{c.email} · criado em {new Date(c.criadoEm).toLocaleDateString('pt-BR')}{c.estado === 'PENDENTE' ? ` · vale até ${new Date(c.expiraEm).toLocaleDateString('pt-BR')}` : ''}{c.estado === 'PENDENTE' && !c.enviadoEm ? ' · e-mail ainda não confirmado como enviado' : ''}</p>
              </div>
              {(c.estado === 'PENDENTE' || c.estado === 'EXPIRADO') && (
                <div className="flex gap-2">
                  <Botao variante="neutro" onClick={() => abrir('reenviar', c)}><RotateCw className="h-4 w-4" aria-hidden="true" />Reenviar</Botao>
                  <Botao variante="fantasma" aria-label={`Cancelar convite de ${c.nome}`} title="Cancelar convite" onClick={() => abrir('cancelar', c)}><X className="h-4 w-4" aria-hidden="true" /></Botao>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {acao && (
        <Modal titulo={acao.tipo === 'reenviar' ? `Reenviar convite: ${acao.convite.nome}` : `Cancelar convite: ${acao.convite.nome}`} descricao={acao.tipo === 'reenviar' ? 'Um novo link é enviado e o anterior deixa de valer.' : 'O link deixa de valer. Você pode criar outra ativação depois.'} aoFechar={() => setAcao(null)} largura="max-w-md"
          rodape={<><Botao variante="neutro" onClick={() => setAcao(null)}>Voltar</Botao><Botao type="submit" form="form-convite" variante={acao.tipo === 'cancelar' ? 'perigo' : 'primario'} carregando={salvando} disabled={!pronta(v, doisFatores)}>{acao.tipo === 'reenviar' ? 'Reenviar' : 'Cancelar convite'}</Botao></>}>
          <form id="form-convite" onSubmit={confirmar} className="space-y-4">
            <Confirmacao valores={v} mudar={(p) => setV((a) => ({ ...a, ...p }))} doisFatores={doisFatores} />
            {erro && <Aviso tom="erro">{erro}</Aviso>}
          </form>
        </Modal>
      )}
    </Cartao>
  );
}

export function BotaoNovaAtivacao({ aoClicar }) {
  return <Botao onClick={aoClicar}><Plus className="h-4 w-4" aria-hidden="true" />Nova ativação</Botao>;
}
