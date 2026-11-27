import { validarProvedor } from './provider.js';
import { ErroDestino, requisicaoSegura } from './http-seguro.js';

// Provedor OFICIAL (W2): WhatsApp Business Platform / Cloud API da Meta. A empresa informa o identificador do número (phone_number_id,
// que não é segredo, fica em whatsapp_conexoes) e o token de acesso (SEGREDO: só existe dentro do callback do cofre, tipo meta_token).
// Rotas usadas (documentação pública da Cloud API, Graph API):
//   GET  /{versao}/{phone_number_id}?fields=display_phone_number,verified_name,quality_rating   → valida token + número
//   POST /{versao}/{phone_number_id}/messages  { messaging_product: 'whatsapp', to, type: 'text', text: { body } } → { messages: [{ id }] }
// Cabeçalho: `Authorization: Bearer <token>`. Toda chamada passa por requisicaoSegura (tempo e tamanho limitados, sem redirecionamento).
// Limites reais da API que este provedor NÃO esconde:
//  • Texto livre só é aceito dentro da janela de 24 h depois de o cliente falar com a empresa (erro 131047 → motivo FORA_JANELA).
//    Para avisar um cliente fora da janela (ex.: lembrete de vencimento) a Meta exige MODELO de mensagem APROVADO; o envio por modelo
//    não faz parte desta etapa e, enquanto não existir, esses envios falham de forma honesta com o motivo FORA_JANELA.
//  • Imagem do plano ainda não é enviada por este provedor (imagemEnviada: false): vai só o texto.
// Não há QR Code: a conexão é por credenciais. O token e o texto das mensagens nunca são logados nem devolvidos.
export const BASE_PADRAO = 'https://graph.facebook.com';
export const VERSAO_PADRAO = process.env.META_GRAPH_VERSAO || 'v23.0';
const digitos = (t) => String(t ?? '').replace(/\D/g, '');

// Códigos de erro da Cloud API (campo error.code) → motivo do sistema. O que não se conhece vira RECUSADO (ou META se for 5xx).
function motivoDoEnvio(status, codigo) {
  if (status === 401 || status === 403 || codigo === 190 || codigo === 10 || (codigo >= 200 && codigo <= 299)) return 'CREDENCIAL';
  if (codigo === 131047) return 'FORA_JANELA';
  if (codigo === 131030) return 'DESTINO_NAO_AUTORIZADO';
  if (codigo === 131026) return 'NUMERO';
  if (status === 429 || codigo === 130429 || codigo === 131056 || codigo === 80007) return 'LIMITE';
  if (codigo === 100 || codigo === 33) return 'CONFIGURACAO';
  return status >= 500 ? 'META' : 'RECUSADO';
}

const MENSAGENS = Object.freeze({
  NAO_CONFIGURADO: 'Informe o identificador do número (Phone Number ID) da API oficial.',
  SEM_TOKEN: 'Configure o token de acesso da Meta em Configurações.',
  CREDENCIAL: 'A Meta recusou o token de acesso: ele pode estar errado, expirado ou sem permissão para este número.',
  CONFIGURACAO: 'A Meta não encontrou este número. Confira o identificador do número (Phone Number ID).',
  COMUNICACAO: 'Não foi possível falar com a Meta agora. Tente de novo em instantes.',
  OUTRO: 'A Meta respondeu de um jeito inesperado. Tente de novo e, se persistir, confira as credenciais.',
});

// Texto para a tela, por motivo de falha do envio (nunca inclui token nem resposta crua da Meta).
export const MENSAGENS_ENVIO = Object.freeze({
  NUMERO: 'O número de destino não é válido para o WhatsApp.',
  CREDENCIAL: 'A Meta recusou o token de acesso. Confira se ele está correto, não expirou e tem permissão para este número.',
  CONFIGURACAO: 'A Meta não encontrou este número. Confira o identificador do número.',
  FORA_JANELA: 'Texto livre só pode ser enviado até 24 horas depois de o cliente falar com a empresa. Fora desse prazo a Meta exige um modelo de mensagem aprovado.',
  DESTINO_NAO_AUTORIZADO: 'Na conta de teste da Meta, o destino precisa estar na lista de números autorizados do painel da Meta.',
  LIMITE: 'A Meta limitou o envio por excesso de mensagens. Tente de novo mais tarde.',
  META: 'A Meta está com instabilidade. Tente de novo em instantes.',
  REDE: 'Não foi possível falar com a Meta agora. Tente de novo em instantes.',
  SEM_TOKEN: 'Configure o token de acesso da Meta.',
  NAO_CONFIGURADO: 'Informe o identificador do número da API oficial.',
  RECUSADO: 'A Meta recusou a mensagem.',
});

export function criarMetaProvider({ db, cofre, http = requisicaoSegura, baseUrl = BASE_PADRAO, versao = VERSAO_PADRAO, permitirLocal = false, resolver } = {}) {
  const config = db.prepare('SELECT meta_phone_number_id FROM whatsapp_conexoes WHERE owner_id = ?');

  // Uma chamada: lê o número DA EMPRESA, usa o token dentro do cofre e devolve { status, json }.
  async function chamar(dono, metodo, sufixo, corpo) {
    const c = config.get(dono);
    if (!c?.meta_phone_number_id) throw new ErroDestino('NAO_CONFIGURADO', MENSAGENS.NAO_CONFIGURADO);
    const r = await cofre.usar(dono, 'meta_token', (token) => http({
      base: baseUrl, caminho: `/${versao}/${c.meta_phone_number_id}${sufixo}`, metodo, corpo, cabecalhos: { Authorization: `Bearer ${token}` }, permitirLocal, ...(resolver ? { resolver } : {}),
    }));
    if (r === null) throw new ErroDestino('SEM_TOKEN', MENSAGENS.SEM_TOKEN);
    return r;
  }
  const falha = (codigo) => ({ ok: false, codigo, mensagem: MENSAGENS[codigo] });

  async function validarConexao(dono) {
    let r;
    try {
      r = await chamar(dono, 'GET', '?fields=display_phone_number,verified_name,quality_rating');
    } catch (e) {
      if (e instanceof ErroDestino && (e.codigo === 'NAO_CONFIGURADO' || e.codigo === 'SEM_TOKEN')) return falha(e.codigo);
      return falha('COMUNICACAO');
    }
    if (r.status === 200 && typeof r.json?.display_phone_number === 'string') {
      const numero = digitos(r.json.display_phone_number);
      return {
        ok: true, codigo: 'VALIDADA', mensagem: 'Conexão validada com a Meta.',
        numero: numero ? `+${numero}` : null,
        nomeVerificado: typeof r.json.verified_name === 'string' ? r.json.verified_name.slice(0, 120) : null,
      };
    }
    if (r.status >= 500 || r.status === 429) return falha('COMUNICACAO');
    const motivo = motivoDoEnvio(r.status, r.json?.error?.code);
    return falha(motivo === 'CREDENCIAL' ? 'CREDENCIAL' : motivo === 'CONFIGURACAO' ? 'CONFIGURACAO' : 'OUTRO');
  }

  return validarProvedor({
    id: 'META_CLOUD',
    rotulo: 'WhatsApp API oficial (Meta)',
    riscoBanimento: false, // integração oficial: não usa a ciência de risco do QR (continua sujeita às políticas da Meta)
    simulavel: false,
    baseUrl,

    // A API oficial não tem QR Code: a conexão é por credenciais (token + número).
    async iniciarPareamento() {
      throw new ErroDestino('SEM_QR', 'A API oficial da Meta não usa QR Code: informe o token e o identificador do número e valide a conexão.');
    },

    validarConexao,

    // Mesmo formato dos outros provedores: conectado = a Meta aceitou token e número AGORA.
    async estado(dono) {
      const r = await validarConexao(dono);
      return { conectado: r.ok, estado: r.codigo, numero: r.numero ?? null };
    },

    // Não há sessão para encerrar na Meta (o acesso é por token): o sistema só marca como desconectado.
    async desconectar() { return true; },

    // Teste de envio por MODELO: o modelo "hello_world" já existe em toda conta de teste da Meta e pode ser enviado FORA da janela de
    // 24 h (texto livre não pode). Serve para provar que o envio real funciona. NUNCA lança: devolve { ok, id } ou { ok: false, motivo }.
    async enviarModeloTeste({ dono, para }) {
      const numero = digitos(para);
      if (numero.length < 10 || numero.length > 15) return { ok: false, motivo: 'NUMERO' };
      try {
        const r = await chamar(dono, 'POST', '/messages', {
          messaging_product: 'whatsapp', recipient_type: 'individual', to: numero, type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } },
        });
        if (r.status < 200 || r.status >= 300) return { ok: false, motivo: motivoDoEnvio(r.status, r.json?.error?.code) };
        const id = r.json?.messages?.[0]?.id;
        return { ok: true, id: typeof id === 'string' ? id.slice(0, 100) : null };
      } catch (e) {
        return { ok: false, motivo: e instanceof ErroDestino ? e.codigo : 'REDE' };
      }
    },

    // Envia texto. NUNCA lança: qualquer problema vira { ok: false, motivo } (a régua conta a falha).
    async enviarTexto({ dono, para, texto }) {
      const numero = digitos(para);
      if (numero.length < 10 || numero.length > 15) return { ok: false, motivo: 'NUMERO' };
      try {
        const r = await chamar(dono, 'POST', '/messages', {
          messaging_product: 'whatsapp', recipient_type: 'individual', to: numero, type: 'text', text: { body: texto, preview_url: false },
        });
        if (r.status < 200 || r.status >= 300) return { ok: false, motivo: motivoDoEnvio(r.status, r.json?.error?.code) };
        const id = r.json?.messages?.[0]?.id;
        return { ok: true, id: typeof id === 'string' ? id.slice(0, 100) : null, imagemEnviada: false };
      } catch (e) {
        return { ok: false, motivo: e instanceof ErroDestino ? e.codigo : 'REDE' };
      }
    },
  });
}
