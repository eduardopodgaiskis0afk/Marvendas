import crypto from 'node:crypto';
import { rateLimit } from 'express-rate-limit';

const MINUTO = 60 * 1000;

// ---------------------------------------------------------------------------
// Bloqueio progressivo por conta
// ---------------------------------------------------------------------------
// 5 falhas seguidas bloqueiam a conta por 1 min; cada falha seguinte dobra (2, 4, 8) até 15 min.
// Login certo zera. Sem nova falha por 24h, o contador recomeça.
// Trade-off assumido: quem erra a senha de propósito pode travar a conta de outra pessoa por até
// 15 min. É o preço de impedir adivinhação de senha; o limite por IP e o teto de 15 min limitam o estrago.
export const FALHAS_ATE_BLOQUEAR = 5;
export const BLOQUEIO_MAX_MIN = 15;
const JANELA_RESET_MS = 24 * 60 * MINUTO;

export const duracaoBloqueioMin = (falhas) =>
  falhas < FALHAS_ATE_BLOQUEAR ? 0 : Math.min(BLOQUEIO_MAX_MIN, 2 ** (falhas - FALHAS_ATE_BLOQUEAR));

const chaveDaConta = (email) => crypto.createHash('sha256').update(email).digest('hex');

export function criarBloqueioConta(db, relogio = () => new Date()) {
  const ler = db.prepare('SELECT falhas, bloqueado_ate, atualizado_em FROM tentativas_login WHERE chave = ?');
  const gravar = db.prepare(
    `INSERT INTO tentativas_login (chave, falhas, bloqueado_ate, atualizado_em) VALUES (?, ?, ?, ?)
     ON CONFLICT(chave) DO UPDATE SET falhas = excluded.falhas, bloqueado_ate = excluded.bloqueado_ate,
                                      atualizado_em = excluded.atualizado_em`
  );
  const apagar = db.prepare('DELETE FROM tentativas_login WHERE chave = ?');
  const limparAntigas = db.prepare('DELETE FROM tentativas_login WHERE atualizado_em < ?');

  return {
    // { bloqueado: false } ou { bloqueado: true, segundos }
    verificar(email) {
      const linha = ler.get(chaveDaConta(email));
      const agora = relogio();
      if (linha?.bloqueado_ate && linha.bloqueado_ate > agora.toISOString()) {
        const segundos = Math.ceil((new Date(linha.bloqueado_ate) - agora) / 1000);
        return { bloqueado: true, segundos };
      }
      return { bloqueado: false };
    },

    registrarFalha(email) {
      const chave = chaveDaConta(email);
      const agora = relogio();
      const linha = ler.get(chave);
      const vencida = linha && agora - new Date(linha.atualizado_em) > JANELA_RESET_MS;
      const falhas = (linha && !vencida ? linha.falhas : 0) + 1;
      const minutos = duracaoBloqueioMin(falhas);
      const ate = minutos ? new Date(agora.getTime() + minutos * MINUTO).toISOString() : null;
      gravar.run(chave, falhas, ate, agora.toISOString());
      limparAntigas.run(new Date(agora.getTime() - JANELA_RESET_MS).toISOString()); // não deixa a tabela crescer
      return { falhas, bloqueadoPorMin: minutos };
    },

    registrarSucesso(email) {
      apagar.run(chaveDaConta(email));
    },
  };
}

export const mensagemBloqueio = (segundos) => {
  const minutos = Math.max(1, Math.ceil(segundos / 60));
  return `Muitas tentativas. Tente novamente em ${minutos} minuto${minutos > 1 ? 's' : ''}.`;
};

// ---------------------------------------------------------------------------
// Limite por IP (camada 1, contra varredura em massa)
// ---------------------------------------------------------------------------
export const LIMITES_PADRAO = {
  login: { windowMs: 15 * MINUTO, limit: 30 },    // só falhas contam (skipSuccessfulRequests)
  cadastro: { windowMs: 60 * MINUTO, limit: 10 },
  esqueci: { windowMs: 60 * MINUTO, limit: 10 },     // pedidos de link de redefinição
  redefinir: { windowMs: 15 * MINUTO, limit: 20 },   // só falhas contam: chute de token
  alterar: { windowMs: 15 * MINUTO, limit: 20 },     // só falhas contam: senha atual errada
  checkout: { windowMs: 60 * MINUTO, limit: 30 },    // pedidos de compra/renovação (cada um cria uma cobrança no banco)
};

export function criarLimitadores(limites = {}) {
  const cfg = {
    login: { ...LIMITES_PADRAO.login, ...limites.login },
    cadastro: { ...LIMITES_PADRAO.cadastro, ...limites.cadastro },
    esqueci: { ...LIMITES_PADRAO.esqueci, ...limites.esqueci },
    redefinir: { ...LIMITES_PADRAO.redefinir, ...limites.redefinir },
    alterar: { ...LIMITES_PADRAO.alterar, ...limites.alterar },
    checkout: { ...LIMITES_PADRAO.checkout, ...limites.checkout },
  };
  const base = {
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ erro: 'Muitas requisições. Aguarde um pouco e tente novamente.' }),
  };
  return {
    login: rateLimit({ ...base, ...cfg.login, skipSuccessfulRequests: true }),
    cadastro: rateLimit({ ...base, ...cfg.cadastro }),
    esqueci: rateLimit({ ...base, ...cfg.esqueci }),
    redefinir: rateLimit({ ...base, ...cfg.redefinir, skipSuccessfulRequests: true }),
    alterar: rateLimit({ ...base, ...cfg.alterar, skipSuccessfulRequests: true }),
    checkout: rateLimit({ ...base, ...cfg.checkout }),
  };
}

// ---------------------------------------------------------------------------
// Cadastro: aberto | convite | fechado
// ---------------------------------------------------------------------------
// Em desenvolvimento o cadastro é aberto. Em produção é FECHADO, a menos que CADASTRO_ABERTO=true
// ou exista um CODIGO_CONVITE (aí só entra quem souber o código).
export function modoCadastro({ producao, aberto, codigoConvite }) {
  const estaAberto = aberto ?? !producao;
  if (estaAberto) return { modo: 'aberto' };
  if (codigoConvite) {
    if (codigoConvite.length < 12) throw new Error('CODIGO_CONVITE precisa ter pelo menos 12 caracteres.');
    return { modo: 'convite', codigoConvite };
  }
  return { modo: 'fechado' };
}

// Comparação em tempo constante (não vaza o código por diferença de tempo)
export function conviteConfere(informado, esperado) {
  if (typeof informado !== 'string') return false;
  const h = (v) => crypto.createHash('sha256').update(v).digest();
  return crypto.timingSafeEqual(h(informado), h(esperado));
}

// ---------------------------------------------------------------------------
// Tratamento de erros: nunca devolve stack, caminho de arquivo nem mensagem interna
// ---------------------------------------------------------------------------
export function tratadoresDeErro(registrarErro) {
  // Sem padrão de propósito: um console.error cru vazaria dados pessoais. Quem monta o app injeta o logger mascarado.
  if (typeof registrarErro !== 'function') throw new TypeError('tratadoresDeErro exige registrarErro (use o logger mascarado).');

  const naoEncontrado = (_req, res) => res.status(404).json({ erro: 'Rota não encontrada.' });

  const erro = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ erro: 'Corpo da requisição inválido.' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ erro: 'Requisição grande demais.' });
    }
    if (err?.type === 'encoding.unsupported' || err?.type === 'charset.unsupported') {
      return res.status(415).json({ erro: 'Formato não suportado.' });
    }
    registrarErro(err); // o detalhe fica só no log do servidor
    return res.status(500).json({ erro: 'Erro interno. Tente novamente.' });
  };

  return { naoEncontrado, erro };
}
