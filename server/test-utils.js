import { abrirBanco } from './db.js';
import { criarApp } from './app.js';
import { MIGRACOES } from './bancos.js';
import { abrirBanco as abrirBancoDe } from './db.js';
import { criarPonte } from './lib/ponte.js';
import { criarCofre } from './lib/cofre.js';
import { criarCripto } from './lib/cripto.js';

// Chave FIXA e pública, só para testes (mesma ideia do .env.test)
export const CHAVE_PONTE_TESTE = Buffer.from('chave-da-ponte-somente-para-testes-0123456789').toString('base64');

// Chave FIXA só para testes (do cofre; diferente da de dados)
export const CHAVE_COFRE_TESTE = Buffer.from('chave-do-cofre-somente-para-testes-9876543210').toString('base64');

export const ORIGEM = 'http://localhost:5173';

// Sobe o app numa porta livre com banco em memória. `relogio` (opcional) fixa a hora do servidor.
// Cada usuário tem o seu próprio cookie de sessão ("jar").
export async function subir(relogio, opcoes = {}) {
  const db = opcoes.db ?? abrirBanco(':memory:');                 // privado.db
  const plataforma = opcoes.plataforma ?? abrirBancoDe(':memory:', MIGRACOES.plataforma); // plataforma.db
  const ponte = opcoes.ponte ?? criarPonte({ chave: CHAVE_PONTE_TESTE, relogio: relogio ?? (() => new Date()) });
  const cofre = opcoes.cofre ?? criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }), relogio: relogio ?? (() => new Date()) });
  const { app } = criarApp({ db, plataforma, origens: [ORIGEM], ...(relogio && { relogio }), ponte, cofre, ...opcoes });
  const servidor = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;

  // Cliente HTTP com cookie próprio
  const novoJar = () => {
    let cookie = '';
    return async (metodo, caminho, corpo) => {
      const resp = await fetch(base + caminho, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const set = resp.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const texto = await resp.text();
      const json = (resp.headers.get('content-type') || '').includes('json');
      return { status: resp.status, corpo: texto && json ? JSON.parse(texto) : null, texto };
    };
  };

  // Cadastra (vira admin da própria conta) e já entra
  const novoUsuario = async (email) => {
    const chamar = novoJar();
    await chamar('POST', '/api/cadastro', { nome: 'Ana Silva', email, senha: '12345678' });
    await chamar('POST', '/api/login', { email, senha: '12345678' });
    return chamar;
  };

  // Entra com credenciais existentes (ex.: um operador criado pelo admin)
  const entrar = async (email, senha) => {
    const chamar = novoJar();
    await chamar('POST', '/api/login', { email, senha });
    return chamar;
  };

  return { db, plataforma, ponte, app, novoUsuario, entrar, fechar: () => servidor.close(), base };
}

export const novoProduto = async (u, extra = {}) =>
  (await u('POST', '/api/produtos', { nome: 'Plano', valorCentavos: 2990, diasValidade: 30, ...extra })).corpo;

export const criarCliente = async (u, produto, extra = {}) =>
  (await u('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: produto.id, ...extra })).corpo;

export const definirVencimento = (s, id, data) =>
  s.db.prepare('UPDATE clientes SET vencimento = ? WHERE id = ?').run(data, id);
