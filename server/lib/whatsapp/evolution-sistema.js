import crypto from 'node:crypto';
import { validarProvedor } from './provider.js';
import { ErroDestino } from './http-seguro.js';
import { EVENTOS_WEBHOOK, criarEnvioEvolution } from './evolution.js';
import { hashDoWebhook, novoTokenWebhook, numeroDoJid } from './webhook.js';

// O2: WhatsApp por QR Code no SERVIDOR DO SISTEMA (a Evolution global que o Super ADM configurou). A empresa só clica em "Conectar":
//   1. o sistema reserva um nome de instância (g<conta>-<aleatório>; nunca o nome da empresa) e gera o TOKEN da instância, que vai
//      para o COFRE da empresa (tipo evolution_sistema_token) ANTES de chamar a Evolution — se a resposta se perder, o próximo
//      clique repete com o MESMO nome e o MESMO token (idempotente);
//   2. POST /instance/create com a API Key GLOBAL (única chamada que usa a chave global), já com o webhook: URL com o nome da
//      instância e um SEGREDO no cabeçalho x-gestor-webhook (só o hash fica no banco);
//   3. todo o resto (QR, estado, número, envio, sair, apagar) usa o TOKEN DA INSTÂNCIA (menor privilégio).
// Rotas, campos e cabeçalhos conferidos no código-fonte oficial (evolution-api, branch main): instance.router.ts,
// instance.controller.ts (createInstance aceita `token` e `webhook.headers`), auth.guard.ts (token da instância vale nas rotas com
// :instanceName; /instance/create só com a chave global), webhook.controller.ts (envia `headers` em cada evento).
// Nada da resposta é guardado além do estado e do número conectado. O QR só passa pela memória da resposta.
export const TIPO_TOKEN = 'evolution_sistema_token';
export const CABECALHO_WEBHOOK = 'x-gestor-webhook';
export const FORMATO_INSTANCIA = /^g\d{1,12}-[a-f0-9]{10}$/;
export const ESTADOS_SISTEMA = Object.freeze({
  CRIANDO: 'Criando a conexão',
  CRIADA: 'Conexão criada: gere o QR Code',
  AGUARDANDO_LEITURA: 'Aguardando a leitura do QR Code',
  CONECTANDO: 'Conectando',
  CONECTADO: 'Conectado',
  DESCONECTADO: 'Desconectado',
  RECUSADO: 'O QR Code expirou várias vezes: gere de novo',
  ERRO: 'Erro na conexão',
});
const QR_VALIDADE_MS = 60_000;
const MSG = {
  INDISPONIVEL: 'O servidor de WhatsApp do sistema não respondeu. Tente de novo em instantes.',
  CHAVE_GLOBAL: 'O servidor de WhatsApp do sistema recusou a conexão. Avise o suporte da plataforma.',
  PERDIDA: 'A conexão desta empresa não existe mais no servidor de WhatsApp. Use "Recriar conexão".',
  INESPERADA: 'O servidor de WhatsApp respondeu de um jeito inesperado. Tente de novo em instantes.',
};
const curto = (t) => String(t).slice(0, 160);

export function criarEvolutionSistemaProvider({ db, cofre, evolutionGlobal, webhookBase = 'http://localhost:3001', relogio = () => new Date(), aleatorio = (n) => crypto.randomBytes(n) }) {
  const ler = db.prepare('SELECT sistema_instancia AS instancia, sistema_estado AS estado FROM whatsapp_conexoes WHERE owner_id = ?');
  const garantirLinha = db.prepare('INSERT OR IGNORE INTO whatsapp_conexoes (owner_id) VALUES (?)');
  const reservar = db.prepare("UPDATE whatsapp_conexoes SET sistema_instancia = ?, sistema_estado = 'CRIANDO', sistema_detalhe = NULL, sistema_webhook_hash = ?, sistema_estado_em = ? WHERE owner_id = ? AND sistema_instancia IS NULL");
  const trocarSegredo = db.prepare('UPDATE whatsapp_conexoes SET sistema_webhook_hash = ? WHERE owner_id = ?');
  const marcarSql = db.prepare('UPDATE whatsapp_conexoes SET sistema_estado = ?, sistema_detalhe = ?, sistema_estado_em = ? WHERE owner_id = ? AND sistema_instancia IS NOT NULL');
  const limpar = db.prepare('UPDATE whatsapp_conexoes SET sistema_instancia = NULL, sistema_estado = NULL, sistema_detalhe = NULL, sistema_webhook_hash = NULL, sistema_estado_em = NULL WHERE owner_id = ?');
  const imagem = db.prepare('SELECT mime, bytes FROM arquivos WHERE id = ? AND owner_id = ?');
  const marcar = (dono, estado, detalhe = null) => marcarSql.run(estado, detalhe === null ? null : curto(detalhe), relogio().toISOString(), dono);
  const urlWebhook = (instancia) => `${String(webhookBase).replace(/\/+$/, '')}/api/webhook/whatsapp-sistema/${instancia}`;
  const webhookCom = (instancia, segredo) => ({ enabled: true, url: urlWebhook(instancia), byEvents: false, base64: false, headers: { [CABECALHO_WEBHOOK]: segredo }, events: [...EVENTOS_WEBHOOK] });

  // Chamada com o TOKEN DA INSTÂNCIA desta empresa (o token só existe dentro do callback do cofre; a base vem do selo global).
  async function comToken(dono, metodo, caminho, corpo) {
    const l = ler.get(dono);
    if (!l?.instancia) throw new ErroDestino('SEM_INSTANCIA', 'A conexão desta empresa ainda não foi criada.');
    const r = await cofre.usar(dono, TIPO_TOKEN, (token) => evolutionGlobal.usar(({ comChave }) => comChave(token)(metodo, caminho.replace('{instancia}', encodeURIComponent(l.instancia)), corpo)));
    if (r === null) throw new ErroDestino('SEM_TOKEN', MSG.PERDIDA);
    return r;
  }
  const recusado = (r) => r.status === 401 || r.status === 403;

  // Cria a instância (ou confirma que ela já existe). Uma por vez por empresa (dois cliques seguidos não criam duas).
  const emCurso = new Map();
  function garantirInstancia(dono) {
    if (!emCurso.has(dono)) emCurso.set(dono, criar(dono).finally(() => emCurso.delete(dono)));
    return emCurso.get(dono);
  }
  async function criar(dono) {
    if (!evolutionGlobal?.configurada()) throw new ErroDestino('NAO_CONFIGURADO', 'O WhatsApp por QR Code do sistema ainda não foi configurado pela plataforma.');
    garantirLinha.run(dono);
    let l = ler.get(dono);
    if (l.instancia && l.estado !== 'CRIANDO') return l;
    const segredo = novoTokenWebhook();
    if (!l.instancia) {
      const nome = `g${dono}-${aleatorio(5).toString('hex')}`;
      cofre.definir(dono, TIPO_TOKEN, aleatorio(32).toString('base64url'), null);
      reservar.run(nome, hashDoWebhook(segredo), relogio().toISOString(), dono);
    } else {
      trocarSegredo.run(hashDoWebhook(segredo), dono);
    }
    l = ler.get(dono);
    let r;
    try {
      r = await cofre.usar(dono, TIPO_TOKEN, (token) => evolutionGlobal.usar(({ chamar }) => chamar('POST', '/instance/create', {
        instanceName: l.instancia, token, qrcode: false, integration: 'WHATSAPP-BAILEYS', webhook: webhookCom(l.instancia, segredo),
      })));
    } catch (e) {
      marcar(dono, 'CRIANDO', e instanceof ErroDestino ? e.message : MSG.INDISPONIVEL);
      throw e instanceof ErroDestino ? e : new ErroDestino('INDISPONIVEL', MSG.INDISPONIVEL);
    }
    if (r === null) { // token sumiu do cofre no meio do caminho: começa de novo do zero
      limpar.run(dono);
      throw new ErroDestino('SEM_TOKEN', 'Tente conectar de novo.');
    }
    if (r.status === 200 || r.status === 201) { marcar(dono, 'CRIADA'); return ler.get(dono); }
    if (recusado(r)) { evolutionGlobal.registrarRecusa(); marcar(dono, 'CRIANDO', MSG.CHAVE_GLOBAL); throw new ErroDestino('CHAVE_GLOBAL', MSG.CHAVE_GLOBAL); }
    if (r.status >= 500) { marcar(dono, 'CRIANDO', MSG.INDISPONIVEL); throw new ErroDestino('INDISPONIVEL', MSG.INDISPONIVEL); }
    // 400 = o nome já existe (ex.: a resposta do primeiro pedido se perdeu). Só aceitamos se a instância reconhecer o NOSSO token;
    // aí o webhook é regravado com o segredo novo.
    const existe = await comToken(dono, 'GET', '/instance/connectionState/{instancia}').catch(() => null);
    if (existe?.status === 200) {
      const w = await comToken(dono, 'POST', '/webhook/set/{instancia}', { webhook: webhookCom(l.instancia, segredo) }).catch(() => null);
      if (w && w.status >= 200 && w.status < 300) { marcar(dono, 'CRIADA'); return ler.get(dono); }
    }
    marcar(dono, 'CRIANDO', `Não foi possível criar a conexão (HTTP ${r.status}).`);
    throw new ErroDestino('EVOLUTION', `Não foi possível criar a conexão (HTTP ${r.status}). Tente de novo em instantes.`);
  }

  // Resposta com o token recusado depois de criada = a instância sumiu da Evolution (apagada por fora). Nada é inventado: vira ERRO.
  const perdida = (dono) => { marcar(dono, 'ERRO', MSG.PERDIDA); return new ErroDestino('INSTANCIA_PERDIDA', MSG.PERDIDA); };

  async function numeroConectado(dono) {
    const l = ler.get(dono);
    const r = await comToken(dono, 'GET', `/instance/fetchInstances?instanceName=${encodeURIComponent(l.instancia)}`).catch(() => null);
    const jid = r?.status === 200 && Array.isArray(r.json) ? r.json.find((i) => i?.name === l.instancia)?.ownerJid : null;
    return numeroDoJid(jid);
  }

  return validarProvedor({
    id: 'EVOLUTION_SISTEMA',
    rotulo: 'WhatsApp por QR Code (servidor do sistema)',
    riscoBanimento: true,
    simulavel: false,

    garantirInstancia,

    // { qr, imagem, expiraEm } | { aguardando: true } (a Evolution ainda está gerando o QR) | { conectado: true }
    async iniciarPareamento(dono) {
      await garantirInstancia(dono);
      const r = await comToken(dono, 'GET', '/instance/connect/{instancia}');
      if (recusado(r) || r.status === 404) throw perdida(dono);
      if (r.status >= 500) throw new ErroDestino('INDISPONIVEL', MSG.INDISPONIVEL);
      if (r.status !== 200 || !r.json || typeof r.json !== 'object') throw new ErroDestino('EVOLUTION', MSG.INESPERADA);
      if (r.json.instance?.state === 'open') return { conectado: true };
      const base64 = typeof r.json.base64 === 'string' && r.json.base64.startsWith('data:image/') ? r.json.base64 : null;
      const codigo = typeof r.json.code === 'string' && r.json.code.length <= 2000 ? r.json.code : null;
      if (!base64 && !codigo) { marcar(dono, 'CONECTANDO'); return { aguardando: true }; }
      marcar(dono, 'AGUARDANDO_LEITURA');
      return { qr: base64 ?? codigo, imagem: base64 !== null, expiraEm: new Date(relogio().getTime() + QR_VALIDADE_MS).toISOString() };
    },

    // { conectado, estado, numero } — estado cru da Evolution: open | connecting | close | refused
    async estado(dono) {
      const atual = ler.get(dono);
      if (!atual?.instancia || atual.estado === 'CRIANDO') return { conectado: false, estado: null, numero: null };
      const r = await comToken(dono, 'GET', '/instance/connectionState/{instancia}');
      if (recusado(r) || r.status === 404) throw perdida(dono);
      if (r.status >= 500) throw new ErroDestino('INDISPONIVEL', MSG.INDISPONIVEL);
      if (r.status !== 200) throw new ErroDestino('EVOLUTION', MSG.INESPERADA);
      const estado = typeof r.json?.instance?.state === 'string' ? r.json.instance.state : null;
      if (estado === 'open') {
        const numero = await numeroConectado(dono);
        marcar(dono, 'CONECTADO');
        return { conectado: true, estado, numero };
      }
      if (estado === 'connecting' && atual.estado !== 'AGUARDANDO_LEITURA') marcar(dono, 'CONECTANDO');
      if (estado === 'close' && ['CONECTADO', 'CONECTANDO', 'ERRO'].includes(atual.estado)) marcar(dono, 'DESCONECTADO');
      if (estado === 'refused') marcar(dono, 'RECUSADO');
      return { conectado: false, estado, numero: null };
    },

    // Sai do WhatsApp (a instância continua existindo: dá para gerar outro QR depois).
    async desconectar(dono) {
      const r = await comToken(dono, 'DELETE', '/instance/logout/{instancia}');
      if (r.status >= 200 && r.status < 300) { marcar(dono, 'DESCONECTADO'); return true; }
      if (recusado(r) || r.status === 404) { perdida(dono); return false; }
      return false;
    },

    // Apaga a instância na Evolution e esquece tudo daqui (nome, segredo do webhook e token do cofre). Usado em "Recriar conexão".
    // Rede fora ou erro 5xx: NÃO esquece (senão a instância ficaria órfã no servidor).
    async excluirInstancia(dono) {
      const l = ler.get(dono);
      if (!l?.instancia) return false;
      let r = null;
      try { r = await comToken(dono, 'DELETE', '/instance/delete/{instancia}'); } catch (e) {
        if (!(e instanceof ErroDestino && e.codigo === 'SEM_TOKEN')) throw e instanceof ErroDestino ? e : new ErroDestino('INDISPONIVEL', MSG.INDISPONIVEL);
      }
      if (r && r.status >= 500) throw new ErroDestino('INDISPONIVEL', MSG.INDISPONIVEL);
      limpar.run(dono);
      cofre.revogar(dono, TIPO_TOKEN, null);
      return true;
    },

    enviarTexto: criarEnvioEvolution({ imagem, chamar: comToken }),
  });
}
