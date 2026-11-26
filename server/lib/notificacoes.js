import { FUSO_NEGOCIO, diferencaDias, hoje } from './datas.js';
import { lerConfig } from './config-conta.js';

// Notificações do painel (T29). Guarda FATOS (JSON); o texto nasce na exibição, com dia da semana, data e hora no fuso da empresa.
export const TIPOS = Object.freeze(['RENOVACAO', 'PAGAMENTO_DIVERGENTE', 'PAGAMENTO_SEM_RENOVACAO']);
const centavosParaReais = (c) => `R$ ${String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(c % 100).padStart(2, '0')}`;
const dias = (n) => `${n} ${n === 1 ? 'dia' : 'dias'}`;

// Compara o DIA do pagamento (no fuso da empresa) com o vencimento: ANTECIPADA, NO_VENCIMENTO ou EM_ATRASO.
export function classificarPagamento(pagoEm, vencimentoRef, fuso = FUSO_NEGOCIO) {
  const diaPago = hoje(pagoEm, fuso);
  const d = diferencaDias(diaPago, vencimentoRef);
  if (d > 0) return { momento: 'ANTECIPADA', diasDiferenca: d };
  if (d === 0) return { momento: 'NO_VENCIMENTO', diasDiferenca: 0 };
  return { momento: 'EM_ATRASO', diasDiferenca: -d };
}

const preparados = new WeakMap();
function sql(db) {
  if (!preparados.has(db)) {
    preparados.set(db, {
      inserir: db.prepare('INSERT OR IGNORE INTO notificacoes_painel (owner_id, tipo, cliente_id, cobranca_id, dados, criada_em) VALUES (?, ?, ?, ?, ?, ?)'),
    });
  }
  return preparados.get(db);
}

// Chamada DENTRO da transação do pagamento: se ela desfaz, a notificação some junto. Repetir para a mesma cobrança não duplica.
export function notificarRenovacao(db, { dono, clienteId, cobrancaId, servico, valorCentavos, pagoEm, vencimentoRef, vencimentoNovo, origem }) {
  const { momento, diasDiferenca } = classificarPagamento(pagoEm, vencimentoRef, lerConfig(db, dono).fuso);
  const dados = { servico, valorCentavos, pagoEm: pagoEm.toISOString(), vencimentoRef, vencimentoNovo: vencimentoNovo ?? null, momento, diasDiferenca, origem };
  const info = sql(db).inserir.run(dono, 'RENOVACAO', clienteId, cobrancaId, JSON.stringify(dados), pagoEm.toISOString());
  return Number(info.changes) === 1;
}

const dataBr = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
// "sexta-feira, 20/11/2026 às 14:32" no fuso informado
export function momentoPorExtenso(instante, fuso = FUSO_NEGOCIO) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instante)).map((x) => [x.type, x.value]));
  return `${p.weekday}, ${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute}`;
}

// { titulo, texto } de uma notificação. `nomeCliente` vem do cadastro (null = removido/anonimizado). Dinheiro só com `verDinheiro`.
export function montarTexto(n, { nomeCliente, fuso = FUSO_NEGOCIO, verDinheiro = false }) {
  const d = n.dados;
  const quem = nomeCliente ? `O cliente ${nomeCliente}` : 'Um cliente (cadastro removido)';
  if (n.tipo === 'RENOVACAO') {
    const quando = d.momento === 'ANTECIPADA' ? `antecipado em ${dias(d.diasDiferenca)}` : d.momento === 'EM_ATRASO' ? `com ${dias(d.diasDiferenca)} de atraso` : 'no dia do vencimento';
    const proximo = d.vencimentoNovo ? ` Novo vencimento: ${dataBr(d.vencimentoNovo)}.` : ' O serviço foi encerrado.';
    const valor = verDinheiro && Number.isInteger(d.valorCentavos) ? ` Valor: ${centavosParaReais(d.valorCentavos)}.` : '';
    return { titulo: 'Cliente renovou', texto: `${quem} renovou ${d.servico}. Pago na ${momentoPorExtenso(d.pagoEm, fuso)} (${quando}).${proximo}${valor}` };
  }
  if (n.tipo === 'PAGAMENTO_DIVERGENTE') return { titulo: 'Pagamento com valor diferente', texto: `${quem} pagou ${d.servico ?? 'um serviço'} com valor diferente do cobrado. Confira antes de dar baixa.` };
  return { titulo: 'Pagamento sem renovação', texto: `${quem} pagou ${d.servico ?? 'um serviço'}, mas não foi possível renovar. Decida se devolve o valor.` };
}
