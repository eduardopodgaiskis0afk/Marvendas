import crypto from 'node:crypto';
import fs from 'node:fs';

// Cofre de credenciais WRITE-ONLY. A API pública NÃO tem "ler": o segredo só chega a quem precisa dele (o
// provedor de pagamento, o cliente do WhatsApp) dentro de um callback de `usar`, no servidor.
export const TIPOS = Object.freeze(['pagamento_token', 'pagamento_segredo_webhook', 'evolution_chave', 'meta_token', 'meta_segredo_app']);
// Tipos do SISTEMA (O2): gravados só pelo servidor (ex.: token da instância que o sistema criou na Evolution). Não aparecem em status()
// e as rotas do cofre da empresa (que usam TIPOS) não os aceitam: a empresa não lê, não troca e não apaga.
export const TIPOS_SISTEMA = Object.freeze(['evolution_sistema_token']);
const ERRO = 'Credencial inválida: use de 8 a 2000 caracteres, sem espaços nem quebras de linha.';

export function criarCofre({ db, cripto, relogio = () => new Date() }) {
  const aad = (owner, tipo) => `cofre:${owner}:${tipo}`;
  const ativa = db.prepare('SELECT id, segredo_cifrado AS c FROM cofre_credenciais WHERE owner_id = ? AND tipo = ? AND revogado_em IS NULL');
  const apagarAtiva = db.prepare('UPDATE cofre_credenciais SET segredo_cifrado = NULL, revogado_em = ? WHERE id = ?');
  const inserir = db.prepare('INSERT INTO cofre_credenciais (owner_id, tipo, segredo_cifrado, configurado_em) VALUES (?, ?, ?, ?)');
  const evento = db.prepare('INSERT INTO cofre_eventos (owner_id, usuario_id, em, acao, tipo, resultado) VALUES (?, ?, ?, ?, ?, ?)');
  const lista = db.prepare('SELECT tipo, configurado_em AS configuradoEm, testado_em AS testadoEm, teste_ok AS testeOk FROM cofre_credenciais WHERE owner_id = ? AND revogado_em IS NULL');
  const marcarTeste = db.prepare('UPDATE cofre_credenciais SET testado_em = ?, teste_ok = ? WHERE id = ?');

  const tipoValido = (tipo) => { if (!TIPOS.includes(tipo) && !TIPOS_SISTEMA.includes(tipo)) throw new Error('Tipo de credencial inválido.'); };
  const transacao = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  return {
    definir(owner, tipo, segredo, usuarioId) {
      tipoValido(tipo);
      if (typeof segredo !== 'string' || segredo.length < 8 || segredo.length > 2000 || [...segredo].some((c) => /\s/.test(c) || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw new Error(ERRO);
      const agora = relogio().toISOString();
      transacao(() => {
        const antiga = ativa.get(owner, tipo);
        if (antiga) apagarAtiva.run(agora, antiga.id);
        inserir.run(owner, tipo, cripto.cifrar(segredo, aad(owner, tipo)), agora);
        evento.run(owner, usuarioId ?? null, agora, 'definido', tipo, null);
      });
    },
    revogar(owner, tipo, usuarioId) {
      tipoValido(tipo);
      const agora = relogio().toISOString();
      return transacao(() => {
        const antiga = ativa.get(owner, tipo);
        if (!antiga) return false;
        apagarAtiva.run(agora, antiga.id);
        evento.run(owner, usuarioId ?? null, agora, 'revogado', tipo, null);
        return true;
      });
    },
    // Só metadados: nunca o segredo, o texto cifrado nem os últimos caracteres.
    status(owner) {
      const por = new Map(lista.all(owner).map((l) => [l.tipo, l]));
      return TIPOS.map((tipo) => {
        const l = por.get(tipo);
        return { tipo, configurado: !!l, configuradoEm: l?.configuradoEm ?? null, testadoEm: l?.testadoEm ?? null, testeOk: l?.testeOk === null || l === undefined ? null : l.testeOk === 1 };
      });
    },
    // O segredo só existe dentro de `fn`. Não configurado → null.
    async usar(owner, tipo, fn) {
      tipoValido(tipo);
      const a = ativa.get(owner, tipo);
      if (!a) return null;
      return fn(cripto.decifrar(a.c, aad(owner, tipo)));
    },
    registrarTeste(owner, tipo, ok, usuarioId) {
      tipoValido(tipo);
      const a = ativa.get(owner, tipo);
      if (!a) return;
      const agora = relogio().toISOString();
      transacao(() => {
        marcarTeste.run(agora, ok ? 1 : 0, a.id);
        evento.run(owner, usuarioId ?? null, agora, 'testado', tipo, ok ? 'ok' : 'falhou');
      });
    },
  };
}

// CHAVE_COFRE: própria (nunca a mesma dos dados pessoais). Obrigatória em produção; em dev gera arquivo local fora do git.
export function carregarChaveCofre({ env = process.env, producao, arquivoDev, logger }) {
  const dados = env.CHAVE_DADOS || env.CHAVE_MESTRA;
  let chave = env.CHAVE_COFRE;
  if (!chave) {
    if (producao) throw new Error('CHAVE_COFRE é obrigatória em produção (diferente de CHAVE_DADOS). Gere com: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"');
    chave = fs.existsSync(arquivoDev) ? fs.readFileSync(arquivoDev, 'utf8').trim() : '';
    if (!chave) {
      chave = crypto.randomBytes(32).toString('base64');
      fs.writeFileSync(arquivoDev, `${chave}\n`, { mode: 0o600 });
      logger?.warn('chave_cofre_dev_gerada', { aviso: 'CHAVE_COFRE ausente: chave de DESENVOLVIMENTO criada em arquivo local. Não use em produção.' });
    }
  }
  if (dados && dados.trim() === chave.trim()) throw new Error('CHAVE_COFRE precisa ser diferente de CHAVE_DADOS.');
  return { chave, chaveAnterior: env.CHAVE_COFRE_ANTERIOR || undefined };
}
