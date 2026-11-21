import crypto from 'node:crypto';

// Sessões do Super ADM. Mais rígidas que as dos compradores:
//  - cookie SameSite=Strict (e __Host- em produção), sem "lembrar-me"
//  - 2 h no máximo (absoluto) e 20 min sem uso (ocioso); no máximo 5 abertas ao mesmo tempo
//  - guardadas só em hash; "revogada" derruba na hora (a checagem é a cada requisição)
const MINUTO = 60 * 1000;
export const DURACAO_MAX_MS = 120 * MINUTO;
export const OCIOSO_MAX_MS = 20 * MINUTO;
export const STEP_UP_MS = 10 * MINUTO;
export const MAX_SESSOES_ATIVAS = 5;

const hashDoToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

function lerCookie(req, nome) {
  const cab = req.headers.cookie;
  if (!cab) return null;
  for (const parte of cab.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nome) {
      try { return decodeURIComponent(parte.slice(i + 1).trim()); } catch { return null; } // cookie lixo = sem sessão
    }
  }
  return null;
}

export function criarSessoesAdm(adm, { producao = false, relogio = () => new Date() } = {}) {
  const NOME = producao ? '__Host-adm' : 'adm_sessao';
  const opcoes = { httpOnly: true, sameSite: 'strict', secure: producao, path: '/' };
  const iso = (ms) => new Date(ms).toISOString();

  const ativas = "revogada_em IS NULL AND expira_em > ? AND ocioso_ate > ?";

  function criar(res, { rede = '', ua = '', confirmado = false } = {}) {
    const agora = relogio().getTime();
    const t = iso(agora);
    // limite de sessões simultâneas: as mais antigas caem
    const abertas = adm.prepare(`SELECT id FROM adm_sessoes WHERE ${ativas} ORDER BY id DESC`).all(t, t);
    for (const velha of abertas.slice(MAX_SESSOES_ATIVAS - 1)) {
      adm.prepare("UPDATE adm_sessoes SET revogada_em = ?, motivo_revogacao = 'limite de sessões' WHERE id = ?").run(t, velha.id);
    }
    const token = crypto.randomBytes(32).toString('base64url'); // sempre novo: sem fixação de sessão
    adm.prepare(
      'INSERT INTO adm_sessoes (id_hash, criada_em, expira_em, ocioso_ate, ultimo_uso_em, ua_resumo, rede_aprox, step_up_ate) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(hashDoToken(token), t, iso(agora + DURACAO_MAX_MS), iso(agora + OCIOSO_MAX_MS), t, ua, rede, confirmado ? iso(agora + STEP_UP_MS) : null);
    res.cookie(NOME, token, opcoes); // cookie de sessão: sem maxAge, some ao fechar o navegador
    return { expiraEm: iso(agora + DURACAO_MAX_MS) };
  }

  // Preenche req.admSessao se o cookie tiver sessão válida, e renova o prazo ocioso (nunca além do absoluto).
  function carregar(req, _res, next) {
    req.admSessao = null;
    const token = lerCookie(req, NOME);
    if (token) {
      const agora = relogio().getTime();
      const t = iso(agora);
      const s = adm.prepare(
        `SELECT id, id_hash, criada_em, expira_em, ocioso_ate, ua_resumo, rede_aprox, step_up_ate FROM adm_sessoes WHERE id_hash = ? AND ${ativas}`
      ).get(hashDoToken(token), t, t);
      if (s) {
        const novoOcioso = iso(Math.min(agora + OCIOSO_MAX_MS, new Date(s.expira_em).getTime()));
        adm.prepare('UPDATE adm_sessoes SET ocioso_ate = ?, ultimo_uso_em = ? WHERE id = ?').run(novoOcioso, t, s.id);
        req.admSessao = { ...s, ocioso_ate: novoOcioso };
      }
    }
    next();
  }

  const exigir = (req, res, next) => (req.admSessao ? next() : res.status(401).json({ erro: 'Sessão expirada. Entre novamente.' }));

  const stepUpValido = (req) => Boolean(req.admSessao?.step_up_ate && req.admSessao.step_up_ate > relogio().toISOString());
  const exigirStepUp = (req, res, next) =>
    stepUpValido(req) ? next() : res.status(403).json({ erro: 'Confirme sua senha e o código do aplicativo para continuar.', exigeStepUp: true });

  return {
    NOME, criar, carregar, exigir, exigirStepUp, stepUpValido,

    marcarStepUp(id) {
      const ate = iso(relogio().getTime() + STEP_UP_MS);
      adm.prepare('UPDATE adm_sessoes SET step_up_ate = ? WHERE id = ?').run(ate, id);
      return ate;
    },

    encerrar(req, res, motivo = 'saída') {
      if (req.admSessao) adm.prepare('UPDATE adm_sessoes SET revogada_em = ?, motivo_revogacao = ? WHERE id = ? AND revogada_em IS NULL').run(relogio().toISOString(), motivo, req.admSessao.id);
      res.clearCookie(NOME, opcoes);
    },

    // Derruba tudo (ou tudo menos uma). Devolve quantas caíram.
    revogarTodas(motivo, { exceto } = {}) {
      const t = relogio().toISOString();
      const r = adm.prepare(`UPDATE adm_sessoes SET revogada_em = ?, motivo_revogacao = ? WHERE ${ativas} AND id IS NOT ?`).run(t, motivo, t, t, exceto ?? null);
      return Number(r.changes);
    },

    revogar(id, motivo = 'revogada pelo dono') {
      return Number(adm.prepare('UPDATE adm_sessoes SET revogada_em = ?, motivo_revogacao = ? WHERE id = ? AND revogada_em IS NULL').run(relogio().toISOString(), motivo, id).changes) === 1;
    },

    listar(atualId) {
      const t = iso(relogio().getTime());
      return adm.prepare(`SELECT id, criada_em AS criadaEm, ultimo_uso_em AS ultimoUsoEm, expira_em AS expiraEm, ua_resumo AS navegador, rede_aprox AS rede FROM adm_sessoes WHERE ${ativas} ORDER BY id DESC`)
        .all(t, t).map((s) => ({ ...s, atual: s.id === atualId }));
    },

    limparAntigas() {
      adm.prepare('DELETE FROM adm_sessoes WHERE expira_em < ?').run(iso(relogio().getTime() - 7 * 24 * 60 * MINUTO));
    },
  };
}
