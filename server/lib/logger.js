// Logger estruturado (1 linha JSON por evento) que MASCARA dados pessoais e segredos ANTES de escrever.
// Regra: nenhum e-mail, telefone, token, cookie ou senha pode chegar ao log em claro, mesmo que alguém
// passe o dado por engano (inclusive dentro de mensagens de erro, que podem trazer pedaços do corpo da requisição).

const NIVEIS = { silencioso: 0, erro: 1, warn: 2, info: 3, debug: 4 };

// ---- mascaramento de texto livre ----
const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const RE_TELEFONE = /\+?\d[\d\s().-]{7,}\d/g;           // 9–15 dígitos com pontuação comum
const RE_TOKEN = /[A-Za-z0-9_-]{32,}/g;                  // cookies de sessão, hashes, chaves, JWT em pedaços

export function mascararEmail(email) {
  const [usuario = '', dominio = ''] = String(email).split('@');
  const [nomeDominio = '', ...resto] = dominio.split('.');
  return `${usuario.slice(0, 1)}***@${nomeDominio.slice(0, 1)}***${resto.length ? `.${resto.join('.')}` : ''}`;
}

export function mascararTelefone(telefone) {
  const bruto = String(telefone).trim();
  const digitos = bruto.replace(/\D/g, '');
  if (digitos.length < 8) return '***';
  // mantém país+DDD (4 primeiros) e os 2 últimos: dá para depurar "é BR/SP?" sem identificar a pessoa
  return `${bruto.startsWith('+') ? '+' : ''}${digitos.slice(0, 4)}${'*'.repeat(Math.max(digitos.length - 6, 1))}${digitos.slice(-2)}`;
}

export function mascararNome(nome) {
  return String(nome).trim().split(/\s+/).filter(Boolean).map((p) => `${p[0]}***`).join(' ') || '***';
}

export function mascararTexto(texto) {
  return String(texto)
    .replace(RE_EMAIL, mascararEmail)
    .replace(RE_TELEFONE, (m) => {
      const n = m.replace(/\D/g, '').length;
      return n >= 10 && n <= 15 ? mascararTelefone(m) : m; // datas e ids curtos não são telefone
    })
    .replace(RE_TOKEN, '[token]');
}

// ---- mascaramento de objetos, pela NOME da chave ----
const CHAVES_REMOVER = /senha|password|token|cookie|authorization|convite|chave|secret|segredo|hash|sid/i;
const CHAVES_EMAIL = /e-?mail/i;
const CHAVES_TELEFONE = /telefone|celular|whatsapp|contato|phone/i;
const CHAVES_NOME = /^(nome|name|cliente|titular)$/i;
const PROFUNDIDADE_MAX = 5;

function mascararValor(valor, chave = '', profundidade = 0) {
  if (valor === null || valor === undefined || typeof valor === 'number' || typeof valor === 'boolean') return valor;
  if (profundidade > PROFUNDIDADE_MAX) return '[profundo demais]';
  if (CHAVES_REMOVER.test(chave)) return '[removido]';

  if (valor instanceof Error) {
    return { nome: valor.name, mensagem: mascararTexto(valor.message), pilha: mascararTexto(valor.stack ?? '') };
  }
  if (typeof valor === 'string') {
    if (CHAVES_EMAIL.test(chave)) return mascararEmail(valor);
    if (CHAVES_TELEFONE.test(chave)) return valor.includes('@') ? mascararEmail(valor) : mascararTelefone(valor);
    if (CHAVES_NOME.test(chave)) return mascararNome(valor);
    return mascararTexto(valor);
  }
  if (Array.isArray(valor)) return valor.map((v) => mascararValor(v, chave, profundidade + 1));
  if (typeof valor === 'object') {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, mascararValor(v, k, profundidade + 1)]));
  }
  return mascararTexto(String(valor));
}

export const mascarar = (valor) => mascararValor(valor);

// ---- logger ----
export function criarLogger({
  nivel = process.env.LOG_NIVEL || 'info',
  escrever = (linha) => console.log(linha),
  relogio = () => new Date(),
} = {}) {
  const limite = NIVEIS[nivel] ?? NIVEIS.info;

  const registrar = (nomeNivel, msg, contexto = {}) => {
    if (NIVEIS[nomeNivel] > limite) return;
    try {
      escrever(JSON.stringify({
        t: relogio().toISOString(),
        nivel: nomeNivel,
        msg: mascararTexto(msg),
        ...mascararValor(contexto),
      }));
    } catch {
      // log nunca derruba a requisição (ex.: objeto circular)
      try { escrever(JSON.stringify({ t: relogio().toISOString(), nivel: nomeNivel, msg: '[falha ao montar o log]' })); } catch { /* sem saída */ }
    }
  };

  return {
    erro: (msg, ctx) => registrar('erro', msg, ctx),
    warn: (msg, ctx) => registrar('warn', msg, ctx),
    info: (msg, ctx) => registrar('info', msg, ctx),
    debug: (msg, ctx) => registrar('debug', msg, ctx),
  };
}
