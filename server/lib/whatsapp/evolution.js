import { validarProvedor } from './provider.js';
import { ErroDestino, requisicaoSegura, validarUrl } from './http-seguro.js';

// Provedor REAL (T37): Evolution API v2 do próprio comprador (endereço + nome da instância + chave da instância, esta no COFRE).
// Rotas usadas (documentação pública da Evolution API v2):
//   GET  /instance/connect/{instancia}          → QR (base64 / código)
//   GET  /instance/connectionState/{instancia}  → { instance: { state: 'open' | 'connecting' | 'close' } }
//   DELETE /instance/logout/{instancia}         → desconecta o número
//   POST /message/sendText/{instancia}          → { number, text }
//   POST /message/sendMedia/{instancia}         → { number, mediatype: 'image', mimetype, caption, media (base64), fileName }
//   POST /webhook/set/{instancia}               → { webhook: { enabled, url, events, ... } }
// Header de autenticação: `apikey`. A chave só existe dentro do callback do cofre. Toda chamada passa por requisicaoSegura (anti-SSRF,
// tempo e tamanho limitados). O texto das mensagens e o QR nunca são logados nem guardados. riscoBanimento = true (WhatsApp não oficial).
export const EVENTOS_WEBHOOK = Object.freeze(['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE']);
const QR_VALIDADE_MS = 60_000;
const digitos = (t) => String(t ?? '').replace(/\D/g, '');

export function criarEvolutionProvider({ db, cofre, relogio = () => new Date(), http = requisicaoSegura, permitirLocal = false, resolver } = {}) {
  const config = db.prepare('SELECT evolution_url, evolution_instancia FROM whatsapp_conexoes WHERE owner_id = ?');
  const imagem = db.prepare('SELECT mime, bytes FROM arquivos WHERE id = ? AND owner_id = ?');

  // Uma chamada: lê a configuração DA EMPRESA, usa a chave dentro do cofre e devolve { status, json }.
  async function chamar(dono, metodo, caminho, corpo) {
    const c = config.get(dono);
    if (!c?.evolution_url || !c?.evolution_instancia) throw new ErroDestino('NAO_CONFIGURADO', 'Informe o endereço e o nome da instância do Evolution.');
    const instancia = encodeURIComponent(c.evolution_instancia);
    const r = await cofre.usar(dono, 'evolution_chave', (chave) => http({
      base: c.evolution_url, caminho: caminho.replace('{instancia}', instancia), metodo, corpo, cabecalhos: { apikey: chave }, permitirLocal, ...(resolver ? { resolver } : {}),
    }));
    if (r === null) throw new ErroDestino('SEM_CHAVE', 'Configure a chave do Evolution em Configurações.');
    return r;
  }

  return validarProvedor({
    id: 'EVOLUTION',
    rotulo: 'WhatsApp (Evolution, não oficial)',
    riscoBanimento: true,
    simulavel: false,

    // Pede o QR ao Evolution. O QR só passa pela memória desta resposta: não é gravado, nem logado.
    async iniciarPareamento(dono) {
      const r = await chamar(dono, 'GET', '/instance/connect/{instancia}');
      if (r.status === 404) throw new ErroDestino('INSTANCIA', 'Instância não encontrada. Confira o nome no Evolution.');
      if (r.status === 401 || r.status === 403) throw new ErroDestino('CHAVE', 'O Evolution recusou a chave. Confira em Configurações.');
      if (r.status !== 200 || !r.json) throw new ErroDestino('EVOLUTION', 'O Evolution não respondeu como esperado.');
      const base64 = typeof r.json.base64 === 'string' && r.json.base64.startsWith('data:image/') ? r.json.base64 : null;
      const codigo = typeof r.json.code === 'string' ? r.json.code : null;
      if (!base64 && !codigo) throw new ErroDestino('EVOLUTION', 'O número já pode estar conectado ou o Evolution não gerou o QR. Atualize o estado.');
      return { qr: base64 ?? codigo, imagem: base64 !== null, expiraEm: new Date(relogio().getTime() + QR_VALIDADE_MS).toISOString() };
    },

    // { conectado, estado } — estado cru do Evolution: open | connecting | close
    async estado(dono) {
      const r = await chamar(dono, 'GET', '/instance/connectionState/{instancia}');
      if (r.status === 404) throw new ErroDestino('INSTANCIA', 'Instância não encontrada. Confira o nome no Evolution.');
      if (r.status === 401 || r.status === 403) throw new ErroDestino('CHAVE', 'O Evolution recusou a chave. Confira em Configurações.');
      if (r.status !== 200) throw new ErroDestino('EVOLUTION', 'O Evolution não respondeu como esperado.');
      const estado = r.json?.instance?.state ?? r.json?.state ?? null;
      return { conectado: estado === 'open', estado: typeof estado === 'string' ? estado : null };
    },

    async desconectar(dono) {
      const r = await chamar(dono, 'DELETE', '/instance/logout/{instancia}');
      return r.status >= 200 && r.status < 300;
    },

    // Avisa o Evolution para onde mandar os eventos (mensagem recebida, status, conexão). Melhor esforço: devolve true/false.
    async configurarWebhook(dono, url) {
      const r = await chamar(dono, 'POST', '/webhook/set/{instancia}', { webhook: { enabled: true, url, byEvents: false, base64: false, events: [...EVENTOS_WEBHOOK] } });
      return r.status >= 200 && r.status < 300;
    },

    // Envia texto (ou imagem com legenda). NUNCA lança: qualquer problema vira { ok: false, motivo } (a régua conta a falha).
    enviarTexto: criarEnvioEvolution({ imagem, chamar }),
  });
}

// Envio pela Evolution v2 (texto ou imagem com legenda), compartilhado pelo modo próprio e pelo modo do sistema (O2).
export function criarEnvioEvolution({ imagem, chamar }) {
  return async function enviarTexto({ dono, para, texto, imagemArquivoId = null }) {
    const numero = digitos(para);
    if (numero.length < 10 || numero.length > 15) return { ok: false, motivo: 'NUMERO' };
    try {
      let r;
      const arquivo = imagemArquivoId ? imagem.get(imagemArquivoId, dono) : null;
      if (arquivo) {
        r = await chamar(dono, 'POST', '/message/sendMedia/{instancia}', { number: numero, mediatype: 'image', mimetype: arquivo.mime, caption: texto, media: Buffer.from(arquivo.bytes).toString('base64'), fileName: 'imagem' });
      } else {
        r = await chamar(dono, 'POST', '/message/sendText/{instancia}', { number: numero, text: texto });
      }
      if (r.status < 200 || r.status >= 300) return { ok: false, motivo: r.status === 401 || r.status === 403 ? 'CHAVE' : r.status >= 500 ? 'EVOLUTION' : 'RECUSADO' };
      const id = r.json?.key?.id ?? r.json?.data?.key?.id ?? null;
      return { ok: true, id: typeof id === 'string' ? id.slice(0, 100) : null, imagemEnviada: Boolean(arquivo) };
    } catch (e) {
      return { ok: false, motivo: e instanceof ErroDestino ? e.codigo : 'REDE' };
    }
  };
}

export { validarUrl };
