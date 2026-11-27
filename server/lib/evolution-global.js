import { selar } from './selo.js';
import { ErroDestino, requisicaoSegura, validarUrl } from './whatsapp/http-seguro.js';

// Configuração GLOBAL da Evolution API (O1): o Super ADM informa o endereço e a API Key global UMA vez; o sistema usa para criar as
// instâncias das empresas (O2). Regras:
//   - a chave global é SELADA com a chave pública da plataforma (lib/selo.js): o api-adm grava, mas não consegue ler de volta;
//   - nenhuma rota, tela, log ou resposta devolve a chave (nem pedaço dela); as empresas nunca a veem;
//   - a verificação é uma chamada REAL à Evolution, feita pelo worker (que abre o selo): GET /instance/fetchInstances com o cabeçalho
//     `apikey` (rota e cabeçalho conferidos no código-fonte oficial, evolution-api: instance.router.ts e auth.guard.ts). Só o CÓDIGO
//     HTTP é usado: a lista de instâncias devolvida nunca é guardada nem logada.
export const AAD_EVOLUTION = 'integracao:evolution';
export const ESTADOS = Object.freeze({
  NAO_CONFIGURADO: 'Não configurado',
  AGUARDANDO_VERIFICACAO: 'Aguardando verificação',
  OK: 'Serviço respondendo e chave aceita',
  CREDENCIAL_RECUSADA: 'A Evolution recusou a API Key',
  INDISPONIVEL: 'Serviço indisponível',
  ENDERECO_RECUSADO: 'Endereço não permitido',
  CHAVE_TROCADA: 'Salve a configuração de novo (a chave do sistema mudou)',
  RESPOSTA_INESPERADA: 'O endereço não respondeu como uma Evolution API v2',
});
const ERRO_CHAVE = 'API Key inválida: use de 8 a 500 caracteres, sem espaços nem quebras de linha.';

export class ErroIntegracao extends Error {
  constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
}

const auditar = (plataforma, agora, ator, acao, detalhe) => plataforma.prepare('INSERT INTO audit_log (em, ator, acao, conta_id, detalhe) VALUES (?, ?, ?, NULL, ?)')
  .run(agora.toISOString(), ator, acao, String(detalhe).slice(0, 200));

// ── api-app / worker ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// Publica a chave PÚBLICA para o api-adm poder selar. Idempotente; corrige se alguém a trocou.
export function publicarChavePublica(plataforma, selo, agora = new Date()) {
  const atual = plataforma.prepare('SELECT publica, kid FROM chave_integracoes WHERE id = 1').get();
  if (atual?.publica === selo.publica && atual?.kid === selo.kid) return false;
  plataforma.prepare(`INSERT INTO chave_integracoes (id, publica, kid, publicada_em) VALUES (1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET publica = excluded.publica, kid = excluded.kid, publicada_em = excluded.publicada_em`).run(selo.publica, selo.kid, agora.toISOString());
  return true;
}

// ── leitura (qualquer processo): SÓ metadados ───────────────────────────────────────────────────────────────────────────────
export function estadoEvolutionGlobal(plataforma) {
  const l = plataforma.prepare('SELECT url, versao, salva_em, estado, verificacao_pedida_em, verificada_em, versao_verificada, detalhe FROM evolution_global WHERE id = 1').get();
  const chave = plataforma.prepare('SELECT kid FROM chave_integracoes WHERE id = 1').get();
  if (!l) return { configurada: false, estado: 'NAO_CONFIGURADO', rotulo: ESTADOS.NAO_CONFIGURADO, sistemaPronto: Boolean(chave) };
  const verificando = l.verificacao_pedida_em !== null;
  return {
    configurada: true,
    url: l.url,
    versao: l.versao,
    salvaEm: l.salva_em,
    estado: l.estado,
    rotulo: ESTADOS[l.estado],
    detalhe: l.detalhe,
    verificando,
    verificacaoPedidaEm: l.verificacao_pedida_em,
    verificadaEm: l.verificada_em,
    sistemaPronto: Boolean(chave),
  };
}

// ── api-adm: gravar / pedir verificação / remover (nunca lê a chave) ───────────────────────────────────────────────────────
export function salvarEvolutionGlobal(plataforma, { url, chave, agora = new Date(), permitirLocal = false }) {
  let base;
  try { ({ base } = validarUrl(url, { permitirLocal })); } catch (e) { throw new ErroIntegracao(e instanceof ErroDestino ? e.message : 'Endereço inválido.'); }
  if (typeof chave !== 'string' || chave.length < 8 || chave.length > 500 || [...chave].some((c) => /\s/.test(c) || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw new ErroIntegracao(ERRO_CHAVE);
  const pub = plataforma.prepare('SELECT publica FROM chave_integracoes WHERE id = 1').get();
  if (!pub) throw new ErroIntegracao('O sistema ainda não gerou a chave de proteção. Inicie o sistema completo (api e worker) uma vez e tente de novo.', 409);
  const t = agora.toISOString();
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const versao = (plataforma.prepare('SELECT versao FROM evolution_global WHERE id = 1').get()?.versao ?? 0) + 1;
    const selado = selar(pub.publica, JSON.stringify({ url: base, chave, versao }), AAD_EVOLUTION);
    plataforma.prepare(`INSERT INTO evolution_global (id, url, credencial_selada, versao, salva_em, estado, verificacao_pedida_em, verificada_em, versao_verificada, detalhe)
      VALUES (1, ?, ?, ?, ?, 'AGUARDANDO_VERIFICACAO', ?, NULL, NULL, NULL)
      ON CONFLICT(id) DO UPDATE SET url = excluded.url, credencial_selada = excluded.credencial_selada, versao = excluded.versao, salva_em = excluded.salva_em,
        estado = 'AGUARDANDO_VERIFICACAO', verificacao_pedida_em = excluded.verificacao_pedida_em, verificada_em = NULL, versao_verificada = NULL, detalhe = NULL`).run(base, selado, versao, t, t);
    auditar(plataforma, agora, 'super_adm', 'evolution_global_salva', `versão ${versao}: ${base}`);
    plataforma.exec('COMMIT');
  } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
  return estadoEvolutionGlobal(plataforma);
}

export function pedirVerificacao(plataforma, agora = new Date()) {
  const r = plataforma.prepare('UPDATE evolution_global SET verificacao_pedida_em = ? WHERE id = 1').run(agora.toISOString());
  if (r.changes === 0) throw new ErroIntegracao('Configure a Evolution antes de verificar.', 409);
  return estadoEvolutionGlobal(plataforma);
}

export function removerEvolutionGlobal(plataforma, agora = new Date()) {
  plataforma.exec('BEGIN IMMEDIATE');
  try {
    const r = plataforma.prepare('DELETE FROM evolution_global WHERE id = 1').run();
    if (r.changes) auditar(plataforma, agora, 'super_adm', 'evolution_global_removida', 'configuração global removida');
    plataforma.exec('COMMIT');
    return r.changes > 0;
  } catch (e) { plataforma.exec('ROLLBACK'); throw e; }
}

// ── api-app / worker: usar e verificar (abrem o selo) ──────────────────────────────────────────────────────────────────────
export function criarEvolutionGlobal({ plataforma, selo, http = requisicaoSegura, permitirLocal = false, resolver, relogio = () => new Date() }) {
  const ler = plataforma.prepare('SELECT url, credencial_selada AS selado, versao FROM evolution_global WHERE id = 1');

  // Abre o selo e confere que o endereço e a versão gravados batem com os de DENTRO do selo. Devolve { base, chave, versao } ou um erro com código.
  function abrir() {
    const l = ler.get();
    if (!l) throw new ErroDestino('NAO_CONFIGURADO', 'A Evolution global não está configurada.');
    let dentro;
    try { dentro = JSON.parse(selo.abrir(l.selado, AAD_EVOLUTION)); } catch { throw new ErroDestino('CHAVE_TROCADA', ESTADOS.CHAVE_TROCADA); }
    if (dentro?.url !== l.url || dentro?.versao !== l.versao || typeof dentro?.chave !== 'string') throw new ErroDestino('CHAVE_TROCADA', 'A configuração gravada não confere. Salve de novo.');
    return { base: dentro.url, chave: dentro.chave, versao: l.versao };
  }

  // A chave só existe dentro de `fn`. Usado pela O2 (criar instâncias das empresas).
  //   chamar(...)          → com a API Key GLOBAL (só para criar instância);
  //   comChave(token)(...) → no MESMO endereço, com o token DA INSTÂNCIA (menor privilégio: conectar, estado, enviar, sair).
  async function usar(fn) {
    const { base, chave } = abrir();
    const com = (apikey) => (metodo, caminho, corpo) => http({ base, caminho, metodo, corpo, cabecalhos: { apikey }, permitirLocal, ...(resolver ? { resolver } : {}) });
    return fn({ base, chamar: com(chave), comChave: com });
  }

  // A Evolution recusou a chave global numa chamada real (ex.: ao criar instância): o estado passa a CREDENCIAL_RECUSADA (o Super ADM vê).
  function registrarRecusa() {
    const l = ler.get();
    if (!l) return false;
    const agora = relogio();
    const m = plataforma.prepare("UPDATE evolution_global SET estado = 'CREDENCIAL_RECUSADA', detalhe = 'Recusada ao criar instância', verificada_em = ?, versao_verificada = versao WHERE id = 1 AND versao = ? AND estado <> 'CREDENCIAL_RECUSADA'").run(agora.toISOString(), l.versao);
    if (m.changes) auditar(plataforma, agora, 'sistema', 'evolution_global_verificada', `versão ${l.versao}: CREDENCIAL_RECUSADA (ao criar instância)`);
    return m.changes > 0;
  }

  // Chamada REAL. Resultado: { estado, detalhe } (sem nada da resposta além do código HTTP).
  async function testar() {
    let aberto;
    try { aberto = abrir(); } catch (e) { return { estado: e.codigo === 'NAO_CONFIGURADO' ? 'NAO_CONFIGURADO' : 'CHAVE_TROCADA', detalhe: null, versao: null }; }
    const { versao } = aberto;
    try {
      const r = await http({ base: aberto.base, caminho: '/instance/fetchInstances', metodo: 'GET', cabecalhos: { apikey: aberto.chave }, permitirLocal, ...(resolver ? { resolver } : {}) });
      if (r.status === 200 && Array.isArray(r.json)) return { estado: 'OK', detalhe: null, versao };
      if (r.status === 401 || r.status === 403) return { estado: 'CREDENCIAL_RECUSADA', detalhe: `HTTP ${r.status}`, versao };
      if (r.status >= 500) return { estado: 'INDISPONIVEL', detalhe: `A Evolution respondeu com erro (HTTP ${r.status}).`, versao };
      return { estado: 'RESPOSTA_INESPERADA', detalhe: `HTTP ${r.status}`, versao };
    } catch (e) {
      if (e instanceof ErroDestino && ['DESTINO_PROIBIDO', 'URL_INVALIDA', 'SO_HTTPS', 'PORTA_PROIBIDA', 'REDIRECIONAMENTO'].includes(e.codigo)) return { estado: 'ENDERECO_RECUSADO', detalhe: e.message, versao };
      if (e instanceof ErroDestino && e.codigo === 'RESPOSTA_GRANDE') return { estado: 'RESPOSTA_INESPERADA', detalhe: e.message, versao };
      return { estado: 'INDISPONIVEL', detalhe: e instanceof ErroDestino ? e.message : 'Não foi possível conectar ao endereço informado.', versao };
    }
  }

  // Verifica e grava o resultado — só se a configuração ainda for a MESMA versão testada (o Super ADM pode ter salvo outra no meio).
  async function verificar() {
    const r = await testar();
    if (r.versao === null) return r;
    const agora = relogio();
    const m = plataforma.prepare(`UPDATE evolution_global SET estado = ?, detalhe = ?, verificada_em = ?, versao_verificada = versao, verificacao_pedida_em = NULL
      WHERE id = 1 AND versao = ?`).run(r.estado, r.detalhe, agora.toISOString(), r.versao);
    if (m.changes) auditar(plataforma, agora, 'sistema', 'evolution_global_verificada', `versão ${r.versao}: ${r.estado}`);
    return r;
  }

  // Worker: só roda quando o Super ADM pediu (salvou ou clicou "Verificar agora").
  let emCurso = false;
  async function verificarPendente() {
    if (emCurso) return null;
    const p = plataforma.prepare('SELECT 1 FROM evolution_global WHERE id = 1 AND verificacao_pedida_em IS NOT NULL').get();
    if (!p) return null;
    emCurso = true;
    try { return await verificar(); } finally { emCurso = false; }
  }

  return { usar, verificar, verificarPendente, registrarRecusa, configurada: () => Boolean(ler.get()) };
}
