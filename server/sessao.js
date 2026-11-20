import crypto from 'node:crypto';

const TTL_CURTO_MS = 12 * 60 * 60 * 1000;          // sem "lembrar-me": 12h, cookie de sessão
const TTL_LONGO_MS = 30 * 24 * 60 * 60 * 1000;     // com "lembrar-me": 30 dias
const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

const hashDoToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

function lerCookie(req, nome) {
  const cabecalho = req.headers.cookie;
  if (!cabecalho) return null;
  for (const parte of cabecalho.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nome) {
      // Cookie vem do cliente e pode ser lixo (ex.: "%" solto). decodeURIComponent lança nesse caso, e
      // isso viraria um 500 para qualquer visitante sem login: valor ilegível = sem sessão.
      try {
        return decodeURIComponent(parte.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function criarSessoes(db, { producao = false, origens = [] } = {}) {
  // Em produção o prefixo __Host- obriga Secure + Path=/ + sem Domain (cookie não vaza p/ subdomínios)
  const NOME_COOKIE = producao ? '__Host-sid' : 'sid';
  const opcoesBase = { httpOnly: true, sameSite: 'lax', secure: producao, path: '/' };

  const inserir = db.prepare('INSERT INTO sessoes (id_hash, usuario_id, criada_em, expira_em) VALUES (?, ?, ?, ?)');
  const buscar = db.prepare(
    `SELECT u.id, u.nome, u.email, u.papel, u.conta_id AS contaId FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
     WHERE s.id_hash = ? AND s.expira_em > ?`
  );
  const apagar = db.prepare('DELETE FROM sessoes WHERE id_hash = ?');
  const apagarDoUsuario = db.prepare('DELETE FROM sessoes WHERE usuario_id = ?');
  const limparExpiradas = db.prepare('DELETE FROM sessoes WHERE expira_em <= ?');

  // Cria sessão nova (sempre token novo: evita session fixation) e grava o cookie.
  function iniciar(res, usuarioId, lembrar = false) {
    const agora = Date.now();
    const ttl = lembrar ? TTL_LONGO_MS : TTL_CURTO_MS;
    const token = crypto.randomBytes(32).toString('base64url'); // 256 bits
    limparExpiradas.run(new Date(agora).toISOString());
    inserir.run(hashDoToken(token), usuarioId, new Date(agora).toISOString(), new Date(agora + ttl).toISOString());
    res.cookie(NOME_COOKIE, token, lembrar ? { ...opcoesBase, maxAge: ttl } : opcoesBase);
  }

  function encerrar(req, res) {
    const token = lerCookie(req, NOME_COOKIE);
    if (token) apagar.run(hashDoToken(token));
    res.clearCookie(NOME_COOKIE, opcoesBase);
  }

  // Preenche req.usuario se o cookie tiver uma sessão válida (não bloqueia).
  function carregarSessao(req, _res, next) {
    const token = lerCookie(req, NOME_COOKIE);
    req.usuario = token ? buscar.get(hashDoToken(token), new Date().toISOString()) ?? null : null;
    next();
  }

  function exigirLogin(req, res, next) {
    if (!req.usuario) return res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' });
    return next();
  }

  // Defesa extra contra CSRF: requisição que muda dados vinda de navegador com Origin
  // fora da lista permitida é recusada (além do SameSite=Lax do cookie).
  function verificarOrigem(req, res, next) {
    const origem = req.headers.origin;
    if (!METODOS_SEGUROS.has(req.method) && origem && !origens.includes(origem)) {
      return res.status(403).json({ erro: 'Origem não permitida.' });
    }
    return next();
  }

  return {
    iniciar,
    encerrar,
    carregarSessao,
    exigirLogin,
    verificarOrigem,
    revogarTodas: (usuarioId) => apagarDoUsuario.run(usuarioId), // usado na troca de senha (T11)
    NOME_COOKIE,
  };
}
