import { ErroConta } from '../contas.js';

// Adaptador da MisticPay (Pix). Só o que a documentação oficial (https://docs.misticpay.com) descreve:
//   Autenticação:  Authorization: Basic BASE64(client_id:client_secret)   (par pk_… / sk_… da tela "API → Chaves de Acesso")
//   Criar Pix:     POST {base}/transactions/create  { amount (reais), payerName, payerDocument (CPF só números), description,
//                  transactionId? (nosso id), projectWebhook? }  → data { transactionId, transactionState, qrCodeBase64, copyPaste, ... }
//   Consultar:     POST {base}/transactions/check   { transactionId } → transaction { transactionId, value (reais), transactionState }
//                  transactionState: PENDENTE | COMPLETO | FALHA (e CANCELADO, DEVOLVIDO, DEVOLVIDO_PARCIAL na listagem)
//   Erros:         { code, message, statusCode, details, requestId }
// A documentação NÃO descreve nenhuma forma de verificar a autenticidade do webhook (sem assinatura nem segredo). Por isso o webhook
// aqui é só um AVISO: o pagamento só é confirmado por uma CONSULTA autenticada (`consultar`). Um corpo de webhook forjado não paga nada.
// As credenciais ficam só neste objeto (vindas do ambiente): nunca vão para log, mensagem de erro ou resposta ao navegador.
export const BASE_PADRAO = 'https://api.misticpay.com/api';
export const ESTADOS = Object.freeze(['PENDENTE', 'COMPLETO', 'FALHA', 'CANCELADO', 'DEVOLVIDO', 'DEVOLVIDO_PARCIAL']);
const TEMPO_MS = 15_000;

// Erro do provedor: mensagem neutra para o comprador; o código fica só para o log (sem dado pessoal nem credencial).
export class ErroProvedor extends Error {
  // `detalhe`: a mensagem do provedor, SÓ para o log (números com 4+ dígitos mascarados: nunca grava CPF nem valores de chave).
  constructor(codigo, status, detalhe = null) { super('O provedor de pagamento não conseguiu processar agora. Tente novamente em instantes.'); this.codigo = codigo; this.status = status; this.detalhe = detalhe; }
}

export function criarBancoMisticPay({ clientId, clientSecret, base = BASE_PADRAO, webhookUrl = null, fetchImpl = globalThis.fetch, tempoMs = TEMPO_MS }) {
  if (typeof clientId !== 'string' || clientId.trim().length < 4 || typeof clientSecret !== 'string' || clientSecret.trim().length < 4) throw new Error('MisticPay: informe MISTICPAY_CLIENT_ID e MISTICPAY_CLIENT_SECRET.');
  if (!/^https:\/\//.test(base)) throw new Error('MisticPay: a URL da API precisa ser https.');
  if (webhookUrl !== null && !/^https:\/\/[^\s]+$/.test(webhookUrl)) throw new Error('MisticPay: a URL do webhook precisa ser https.');
  const autorizacao = `Basic ${Buffer.from(`${clientId.trim()}:${clientSecret.trim()}`).toString('base64')}`;
  const raiz = base.replace(/\/+$/, '');

  async function chamar(caminho, corpo) {
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), tempoMs);
    let resposta;
    try {
      resposta = await fetchImpl(`${raiz}${caminho}`, { method: 'POST', headers: { Authorization: autorizacao, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: controle.signal, redirect: 'error' });
    } catch (e) {
      throw new ErroProvedor(e?.name === 'AbortError' ? 'TEMPO_ESGOTADO' : 'REDE', 0);
    } finally { clearTimeout(relogio); }
    let json;
    try { json = await resposta.json(); } catch { json = null; }
    if (!resposta.ok) {
      const detalhe = typeof json?.message === 'string' ? json.message.replace(/d{4,}/g, '****').replace(/(pk|sk)_[A-Za-z0-9]+/g, '$1_****').slice(0, 200) : null;
      const rastreio = typeof json?.requestId === 'string' ? json.requestId.slice(0, 80) : resposta.headers.get('x-request-id')?.slice(0, 80) ?? null; // o suporte da MisticPay localiza a chamada por ele
      throw new ErroProvedor(typeof json?.code === 'string' ? json.code.slice(0, 40) : `HTTP_${resposta.status}`, resposta.status, rastreio ? `${detalhe ?? ''} [requestId ${rastreio}]` : detalhe);
    }
    return json;
  }

  return {
    nome: 'misticpay',
    confirmaPorConsulta: true, // o webhook não é assinado: a confirmação vem de `consultar`
    exigeCpf: true,

    // { valorCentavos, pagador: { nome, cpf }, descricao, referencia } → { idExterno, copiaECola, qrCodeBase64, estado }
    async criarCobranca({ valorCentavos, pagador, descricao, referencia }) {
      if (!Number.isSafeInteger(valorCentavos) || valorCentavos < 1) throw new ErroConta('Valor inválido para cobrança.');
      if (!pagador?.nome || !/^\d{11}$/.test(pagador?.cpf ?? '')) throw new ErroConta('Informe o nome e o CPF de quem vai pagar.');
      if (typeof descricao !== 'string' || descricao.trim().length < 3) throw new ErroConta('Descrição do pagamento inválida.');
      const r = await chamar('/transactions/create', {
        amount: valorCentavos / 100, payerName: pagador.nome, payerDocument: pagador.cpf, description: descricao.slice(0, 140),
        ...(referencia && { transactionId: referencia }), ...(webhookUrl && { projectWebhook: webhookUrl }),
      });
      const d = r?.data;
      const id = d?.transactionId === undefined || d?.transactionId === null ? '' : String(d.transactionId);
      if (id.length < 1 || typeof d?.copyPaste !== 'string' || d.copyPaste.length < 10) throw new ErroProvedor('RESPOSTA_INESPERADA', 200);
      return {
        idExterno: id, copiaECola: d.copyPaste,
        qrCodeBase64: typeof d.qrCodeBase64 === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(d.qrCodeBase64) ? d.qrCodeBase64 : null,
        estado: ESTADOS.includes(d.transactionState) ? d.transactionState : 'PENDENTE',
      };
    },

    // Consulta autenticada: a ÚNICA fonte que confirma pagamento. → { estado, valorCentavos }
    async consultar(idExterno) {
      const r = await chamar('/transactions/check', { transactionId: String(idExterno) });
      const t = r?.transaction;
      if (!t || String(t.transactionId) !== String(idExterno) || !ESTADOS.includes(t.transactionState)) throw new ErroProvedor('RESPOSTA_INESPERADA', 200);
      const valor = typeof t.value === 'number' && Number.isFinite(t.value) ? Math.round(t.value * 100) : null;
      return { estado: t.transactionState, valorCentavos: valor };
    },

    // Do corpo do webhook só se aproveita o id da transação (para saber O QUE consultar). Nada mais é confiável.
    idDoWebhook(corpo) {
      const id = corpo?.transactionId;
      if ((typeof id !== 'string' && typeof id !== 'number') || String(id).length < 1 || String(id).length > 80) return null;
      return String(id);
    },
  };
}

// CPF: 11 dígitos com os dígitos verificadores certos (sem formatação no envio). Devolve só os números ou null.
export function cpfValido(texto) {
  const d = String(texto ?? '').replace(/[.\-\s]/g, '');
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return null;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i += 1) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]) ? d : null;
}
