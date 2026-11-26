import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarClock } from 'lucide-react';
import { chamarApi } from '../api.js';
import { formatarData } from '../lib/datas.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Aviso, Botao, Campo, Cartao, Pagina, Selo } from '../ui/blocos.jsx';
import { MODALIDADES, PERIODOS, ROTULO_TIPO, VALIDADES_RAPIDAS, formularioInicial, montarCorpo } from './servicos.js';

const CLASSE = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';

function Selecao({ id, rotulo, ajuda, children, ...resto }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-fg">{rotulo}</label>
      <select id={id} className={CLASSE} {...resto}>{children}</select>
      {ajuda && <p className="mt-1 text-xs text-fg-subtle">{ajuda}</p>}
    </div>
  );
}

const dataLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Tela completa "Adicionar serviço": o plano só preenche os padrões; tudo é editável para ESTE cliente.
// A prévia ao vivo usa o mesmo motor do servidor (POST /api/contratacoes/previa), então o que aparece é o que será cobrado.
export default function AdicionarServico({ cliente, produtos, aoVoltar, aoCriar }) {
  const [f, setF] = useState(() => formularioInicial(dataLocal()));
  const [outraValidade, setOutraValidade] = useState(false);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [previa, setPrevia] = useState({ estado: 'vazio' });
  const sequencia = useRef(0);
  const mudar = (campo) => (e) => setF((a) => ({ ...a, [campo]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const escolherPlano = (e) => {
    const plano = produtos.find((p) => p.id === e.target.value);
    if (!plano) return setF((a) => ({ ...a, produtoId: '' }));
    const p = formularioInicial(f.inicio, plano);
    setOutraValidade(false);
    return setF((a) => ({ ...a, produtoId: p.produtoId, nomeServico: p.nomeServico, valor: p.valor, validadeDias: p.validadeDias, modalidade: p.modalidade, intervalo: p.intervalo }));
  };

  const montado = useMemo(() => montarCorpo(f), [f]);

  // Prévia: espera 350 ms sem digitar; resposta antiga nunca sobrescreve a mais nova.
  useEffect(() => {
    if (montado.erro) return undefined;
    const minha = ++sequencia.current;
    const t = setTimeout(async () => {
      setPrevia((p) => ({ ...p, carregando: true }));
      const { ok, dados } = await chamarApi('/api/contratacoes/previa', { metodo: 'POST', corpo: { ...montado.corpo, quantidade: 6 } });
      if (minha !== sequencia.current) return;
      setPrevia(ok ? { estado: 'ok', ...dados } : { estado: 'incompleto', texto: dados?.erro || 'Não foi possível calcular a prévia.' });
    }, 350);
    return () => clearTimeout(t);
  }, [montado]);

  const salvar = async (e) => {
    e.preventDefault();
    if (salvando) return;
    if (montado.erro) return setErro(montado.erro);
    setSalvando(true);
    setErro('');
    const { ok, dados } = await chamarApi(`/api/clientes/${cliente.id}/contratacoes`, { metodo: 'POST', corpo: montado.corpo });
    setSalvando(false);
    if (!ok) return setErro(dados?.erro || 'Não foi possível adicionar o serviço.');
    return aoCriar(dados);
  };

  const vista = montado.erro ? { estado: 'incompleto', texto: montado.erro } : previa;
  const validadeRapida = f.validadeDias === '' || VALIDADES_RAPIDAS.includes(Number(f.validadeDias));
  const mostraOutra = outraValidade || !validadeRapida;
  const hojeData = dataLocal();

  return (
    <Pagina
      titulo="Adicionar serviço"
      descricao={`Cliente: ${cliente.nome}. O plano é só um modelo: tudo abaixo vale apenas para este cliente.`}
      acoes={<Botao variante="neutro" onClick={aoVoltar}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Voltar aos serviços</Botao>}
    >
      <form id="form-servico" onSubmit={salvar} className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          <Cartao titulo="1. Serviço" descricao="Escolha um plano para preencher os padrões, ou crie um serviço avulso.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Selecao id="sv-plano" rotulo="Plano (modelo)" value={f.produtoId} onChange={escolherPlano}>
                <option value="">Serviço avulso (sem plano)</option>
                {produtos.map((p) => <option key={p.id} value={p.id}>{p.nome} · {formatarReais(Math.round(p.valor * 100))}</option>)}
              </Selecao>
              <Campo id="sv-nome" rotulo="Nome do serviço" value={f.nomeServico} onChange={mudar('nomeServico')} maxLength={80} placeholder="Ex.: Yoga" data-foco-inicial />
              <Campo id="sv-valor" rotulo="Valor da cobrança (R$)" value={f.valor} onChange={mudar('valor')} inputMode="decimal" placeholder="100,00" ajuda="Pode ser diferente do valor do plano, só para este cliente." />
            </div>
          </Cartao>

          <Cartao titulo="2. Início" descricao="Início do serviço e primeiro vencimento são coisas diferentes: nada é cobrado antes do primeiro vencimento.">
            <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
              <Campo id="sv-inicio" rotulo="Início do serviço" type="date" value={f.inicio} onChange={mudar('inicio')} ajuda="Pode ser hoje ou uma data futura." />
              <Campo id="sv-primeiro" rotulo="Primeiro vencimento" type="date" value={f.primeiroVencimento} onChange={mudar('primeiroVencimento')} ajuda="Quando acontece a 1ª cobrança." />
              <Campo id="sv-valini" rotulo="Início da validade" type="date" value={f.validadeInicio} onChange={mudar('validadeInicio')} ajuda="Em branco = igual ao início do serviço." />
            </div>
          </Cartao>

          <Cartao titulo="3. Cobrança" descricao="Como os próximos vencimentos são calculados.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Selecao id="sv-modalidade" rotulo="Recorrência" value={f.modalidade} onChange={mudar('modalidade')}>
                {MODALIDADES.map((m) => <option key={m.id} value={m.id}>{m.rotulo}</option>)}
              </Selecao>
              {f.modalidade === 'DATA_FIXA_MENSAL' && <Campo id="sv-dia" rotulo="Dia do mês" type="number" min="1" max="31" value={f.diaFixo} onChange={mudar('diaFixo')} placeholder={f.primeiroVencimento.slice(8, 10)} ajuda="Em branco = dia do primeiro vencimento. Dia 31 em mês curto vence no último dia." />}
              {f.modalidade === 'INTERVALO_DIAS' && <Campo id="sv-intervalo" rotulo="A cada quantos dias" type="number" min="1" max="3650" value={f.intervalo} onChange={mudar('intervalo')} />}
              {f.modalidade === 'INTERVALO_MESES' && <Campo id="sv-intervalo" rotulo="A cada quantos meses" type="number" min="1" max="24" value={f.intervalo} onChange={mudar('intervalo')} />}
              {f.modalidade === 'PERSONALIZADA' && (
                <div className="sm:col-span-2">
                  <label htmlFor="sv-datas" className="mb-1.5 block text-sm font-medium text-fg">Datas dos vencimentos seguintes</label>
                  <textarea id="sv-datas" rows={3} value={f.datas} onChange={mudar('datas')} placeholder="15/01/2027, 20/03/2027" className={CLASSE} />
                  <p className="mt-1 text-xs text-fg-subtle">Depois do primeiro vencimento, no formato DD/MM/AAAA, separadas por vírgula.</p>
                </div>
              )}
              <Selecao id="sv-periodo" rotulo="Primeiro período" value={f.periodoInicial} onChange={mudar('periodoInicial')} ajuda="Cortesia não cobra o primeiro período; a 1ª cobrança vem no ciclo seguinte.">
                {PERIODOS.map((p) => <option key={p.id} value={p.id} disabled={p.id !== 'INTEGRAL' && f.modalidade === 'UNICA'}>{p.rotulo}</option>)}
              </Selecao>
              {f.periodoInicial === 'PROPORCIONAL' && <Campo id="sv-vprimeiro" rotulo="Valor do 1º período (R$)" value={f.valorPrimeiro} onChange={mudar('valorPrimeiro')} inputMode="decimal" ajuda="Em branco = calculado pelos dias do período." />}
            </div>
          </Cartao>

          <Cartao titulo="4. Validade" descricao="Quantos dias o pagamento cobre. É independente do intervalo entre vencimentos.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Selecao
                id="sv-validade" rotulo="Validade" value={mostraOutra ? 'outra' : f.validadeDias}
                onChange={(e) => { if (e.target.value === 'outra') { setOutraValidade(true); } else { setOutraValidade(false); setF((a) => ({ ...a, validadeDias: e.target.value })); } }}
              >
                <option value="">Sem validade definida</option>
                {VALIDADES_RAPIDAS.map((d) => <option key={d} value={d}>{d} dias</option>)}
                <option value="outra">Personalizada…</option>
              </Selecao>
              {mostraOutra && <Campo id="sv-validade-n" rotulo="Dias de validade" type="number" min="1" max="3650" value={f.validadeDias} onChange={mudar('validadeDias')} />}
            </div>
          </Cartao>

          <Cartao titulo="5. Avisos" descricao="Mensagens de cobrança deste serviço (no máximo 12 por ciclo, para proteger o seu número).">
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="sv-antes" rotulo="Dias antes do vencimento" value={f.antes} onChange={mudar('antes')} ajuda="Ex.: 7, 3, 1. O maior é o primeiro aviso e define quando a cobrança nasce." />
              <Campo id="sv-apos" rotulo="Dias depois do vencimento" value={f.apos} onChange={mudar('apos')} ajuda="Ex.: 1, 3, 7. Em branco = nenhum." />
              <label className="flex items-center gap-2 text-sm text-fg sm:col-span-2">
                <input type="checkbox" checked={f.noVencimento} onChange={mudar('noVencimento')} className="h-4 w-4 accent-[rgb(var(--primary))]" />
                Avisar também no dia do vencimento
              </label>
            </div>
          </Cartao>

          {erro && <Aviso tom="erro">{erro}</Aviso>}
          <div className="flex flex-wrap justify-end gap-2">
            <Botao variante="neutro" onClick={aoVoltar}>Cancelar</Botao>
            <Botao type="submit" carregando={salvando} disabled={Boolean(montado.erro)}>Adicionar serviço</Botao>
          </div>
        </div>

        <aside className="order-first xl:sticky xl:top-4 xl:order-last" aria-label="Prévia dos vencimentos">
          <Cartao titulo="Próximos vencimentos" descricao="Calculado com as regras acima.">
            {vista.estado === 'ok' ? (
              <div className={vista.carregando ? 'opacity-60' : ''}>
                <ol className="divide-y divide-line text-sm">
                  {vista.calendario.map((l, i) => (
                    <li key={`${l.vencimento}-${i}`} className="flex items-center justify-between gap-3 py-2">
                      <span className="font-medium text-fg">{formatarData(l.vencimento)}</span>
                      <span className="flex items-center gap-2 text-fg-muted">
                        {l.tipo !== 'NORMAL' && <Selo tom={l.tipo === 'CORTESIA' ? 'sucesso' : 'alerta'}>{ROTULO_TIPO[l.tipo]}</Selo>}
                        {formatarReais(l.valorCentavos)}
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="mt-4 flex gap-2 rounded-lg bg-surface-2 p-3 text-xs text-fg-muted">
                  <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {vista.cobrancaGeradaEm && vista.cobrancaGeradaEm > hojeData
                      ? <>Nada é cobrado hoje. A cobrança será criada em <strong>{formatarData(vista.cobrancaGeradaEm)}</strong> e o 1º vencimento a cobrar é <strong>{formatarData(vista.proximoVencimento)}</strong>.</>
                      : <>A cobrança do vencimento <strong>{formatarData(vista.proximoVencimento)}</strong> já poderá ser criada.</>}
                  </span>
                </p>
              </div>
            ) : (
              <p className="text-sm text-fg-muted" role="status">{vista.estado === 'incompleto' ? vista.texto : 'Preencha os dados para ver a prévia.'}</p>
            )}
          </Cartao>
        </aside>
      </form>
    </Pagina>
  );
}
