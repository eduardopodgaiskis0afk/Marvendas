import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bell, CalendarClock, CheckCircle2, Eye, EyeOff, Receipt, TrendingUp, Users, Wallet } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Cartao, CartaoNumero, Pagina, Vazio } from '../ui/blocos.jsx';
import GraficoBarras, { BarrasHorizontais } from '../ui/Graficos.jsx';
import { irPara } from '../ui/roteador.js';
import ListaDashboard from './ListaDashboard.jsx';

// Todos os números vêm de /api/dashboard (uma definição por métrica, no servidor, dia de São Paulo). A tela só mostra.
const DIAS_ALERTA = 3;
const rotuloPrazo = (dias) => (dias === 0 ? 'Hoje' : dias === 1 ? 'Amanhã' : `Em ${dias} dias`);
const iniciais = (nome) => nome.split(' ').slice(0, 2).map((p) => p[0]).join('').toUpperCase();
const mesPorExtenso = (mes) => new Date(`${mes}-01T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
const diaCurto = (data) => new Date(`${data}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const reaisCurto = (centavos) => formatarReais(centavos).replace(/\s/g, ' ').replace(',00', '');

const SERIES = [
  { id: 'pedidos', rotulo: 'Pedidos', Icone: Receipt, campo: 'pedidos', formatar: (n) => String(n), tom: 'primario' },
  { id: 'receita', rotulo: 'Receita', Icone: Wallet, campo: 'receitaCentavos', formatar: reaisCurto, tom: 'sucesso' },
  { id: 'ganhos', rotulo: 'Ganhos', Icone: TrendingUp, campo: 'ganhosCentavos', formatar: reaisCurto, tom: 'alerta' },
];

function lerOculto() { try { return localStorage.getItem('ocultar-valores') === '1'; } catch { return false; } }

export default function Dashboard({ clientes, produtos, usuario }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [oculto, setOculto] = useState(lerOculto);
  const [serie, setSerie] = useState('pedidos');
  const [lista, setLista] = useState(null); // 'total' | 'inadimplentes' | 'ativos' | 'expiram-hoje' (modal aberto pelo cartão)

  const carregar = useCallback(async () => {
    const r = await chamarApi('/api/dashboard');
    if (r.ok) { setDados(r.dados); setErro(''); } else if (r.status !== 401) setErro(r.dados?.erro || 'Não foi possível carregar o dashboard.');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { carregar(); }, [carregar]);

  const alternarOculto = () => {
    const novo = !oculto;
    setOculto(novo);
    try { localStorage.setItem('ocultar-valores', novo ? '1' : '0'); } catch { /* sem armazenamento */ }
  };
  const dinheiro = (centavos) => (oculto ? 'R$ ••••' : formatarReais(centavos));

  const c = dados?.contadores;
  const f = dados?.financeiro;
  const proximos = clientes.filter((x) => x.diasEfetivos !== null && x.diasEfetivos >= 0 && x.diasEfetivos <= DIAS_ALERTA).sort((a, b) => a.diasEfetivos - b.diasEfetivos);
  const primeiroNome = (usuario?.nome ?? '').trim().split(/\s+/)[0] || '';
  const atual = SERIES.find((s) => s.id === serie);

  return (
    <Pagina titulo={primeiroNome ? `Olá, ${primeiroNome}` : 'Dashboard'} descricao="Um resumo do que está acontecendo com os seus clientes e o seu caixa." acoes={f ? <Botao variante="fantasma" onClick={alternarOculto} aria-pressed={oculto}>{oculto ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}{oculto ? 'Mostrar valores' : 'Ocultar valores'}</Botao> : null}>
      {erro && <Aviso tom="erro">{erro}</Aviso>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <CartaoNumero rotulo="Total de clientes" valor={c ? c.total : '—'} Icone={Users} aoClicar={() => setLista('total')} />
        <CartaoNumero rotulo="Inadimplentes" valor={c ? c.inadimplentes : '—'} Icone={AlertTriangle} tom="perigo" detalhe="Vencimento já passou" aoClicar={() => setLista('inadimplentes')} />
        <CartaoNumero rotulo="Ativos" valor={c ? c.ativos : '—'} Icone={CheckCircle2} tom="sucesso" aoClicar={() => setLista('ativos')} />
        <CartaoNumero rotulo="Expiram hoje" valor={c ? c.expiramHoje : '—'} Icone={CalendarClock} tom="alerta" aoClicar={() => setLista('expiram-hoje')} />
      </div>

      <Cartao titulo="Próximos vencimentos" acoes={<Botao variante="neutro" onClick={() => irPara('/clientes')}>Ver clientes</Botao>} semPadding>
        {proximos.length === 0 ? (
          <Vazio titulo="Nada vence nos próximos dias" texto={`Nenhum cliente vence nos próximos ${DIAS_ALERTA} dias.`} Icone={Bell} />
        ) : (
          <ul className="divide-y divide-line">
            {proximos.map((cl) => {
              const plano = produtos.find((p) => p.id === cl.produtoId);
              return (
                <li key={cl.id} className="flex items-center gap-4 px-5 py-4">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary-text">{iniciais(cl.nome)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fg">{cl.nome}</p>
                    <p className="truncate text-sm text-fg-muted">{plano?.nome || 'Plano removido'} · vence em {formatarData(cl.dataVencimentoEfetivo)}</p>
                  </div>
                  <span className={`whitespace-nowrap text-sm font-medium ${cl.diasEfetivos <= 1 ? 'text-warn' : 'text-fg-muted'}`}>{rotuloPrazo(cl.diasEfetivos)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Cartao>

      <div className="grid gap-6 lg:grid-cols-2">
        <Cartao titulo="Estatísticas detalhadas" descricao="Clientes por situação">
          <BarrasHorizontais
            titulo="Clientes por situação" mensagemVazia="Cadastre clientes para ver as estatísticas."
            dados={[
              { rotulo: 'Total', valor: c?.total ?? 0, tom: 'primario' }, { rotulo: 'Inadimplentes', valor: c?.inadimplentes ?? 0, tom: 'perigo' },
              { rotulo: 'Ativos', valor: c?.ativos ?? 0, tom: 'sucesso' }, { rotulo: 'Expiram hoje', valor: c?.expiramHoje ?? 0, tom: 'alerta' },
              { rotulo: 'Sem serviço ativo', valor: c?.semServico ?? 0, tom: 'neutro' },
            ]}
          />
        </Cartao>

        {f ? (
          <Cartao titulo="Transações" descricao={`Últimas ${dados.transacoes.length} renovações recebidas`} semPadding>
            {dados.transacoes.length === 0 ? (
              <Vazio Icone={Receipt} titulo="Nenhuma transação ainda" texto="Quando um cliente renovar, o pagamento aparece aqui." />
            ) : (
              <ul className="divide-y divide-line">
                {dados.transacoes.map((t) => (
                  <li key={t.id} className="flex items-center gap-3 px-5 py-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-success-soft text-xs font-semibold text-success">{iniciais(t.cliente)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-fg">{t.cliente}</p>
                      <p className="truncate text-xs text-fg-muted">{t.plano ?? 'Plano removido'} · {quando(t.pagoEm)}</p>
                    </div>
                    <span className="whitespace-nowrap text-sm font-semibold text-success">{dinheiro(t.valorCentavos)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Cartao>
        ) : null}
      </div>

      {f && (
        <Cartao titulo="Relatórios de ganhos" descricao="Últimos 7 dias (dia de São Paulo)">
          <div role="tablist" aria-label="Tipo de relatório" className="mb-4 inline-flex rounded-lg border border-line bg-bg p-0.5">
            {SERIES.map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={serie === s.id} onClick={() => setSerie(s.id)}
                className={`inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${serie === s.id ? 'bg-primary-soft text-primary-text' : 'text-fg-muted hover:text-fg'}`}>
                <s.Icone className="h-4 w-4" aria-hidden="true" />{s.rotulo}
              </button>
            ))}
          </div>
          <GraficoBarras
            titulo={atual.rotulo} formatar={oculto && atual.id !== 'pedidos' ? () => '•' : atual.formatar} mensagemVazia="Sem movimentação nos últimos 7 dias."
            dados={dados.semana.map((d) => ({ rotulo: diaCurto(d.data), valor: d[atual.campo], tom: d[atual.campo] < 0 ? 'perigo' : atual.tom }))}
          />
        </Cartao>
      )}

      {f && (
        <Cartao
          titulo="Resumo financeiro" descricao={`Mês atual: ${mesPorExtenso(f.mes)}. Receitas × despesas.`}
          
        >
          <dl className="grid grid-cols-2 gap-5 lg:grid-cols-4">
            {[['Recebido', f.recebidoCentavos, 'text-success'], ['Despesas', f.despesasCentavos, 'text-danger'], ['Lucro real', f.lucroCentavos, f.lucroCentavos < 0 ? 'text-danger' : 'text-fg'], ['A receber', f.aReceberCentavos, 'text-warn']].map(([rotulo, valor, cor]) => (
              <div key={rotulo}>
                <dt className="text-sm text-fg-muted">{rotulo}</dt>
                <dd className={`mt-1 text-xl font-semibold tracking-tight ${cor}`}>{dinheiro(valor)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-xs text-fg-subtle">A receber = valor dos planos de quem vence até o fim do mês (inclui quem já venceu).</p>
        </Cartao>
      )}

      {dados && !f && <Aviso>Os valores financeiros (recebido, despesas, lucro e gráficos de ganhos) são visíveis só para o administrador da conta.</Aviso>}
      {lista && <ListaDashboard tipo={lista} oculto={oculto} aoFechar={() => setLista(null)} />}
    </Pagina>
  );
}
