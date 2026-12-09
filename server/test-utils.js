import { abrirBanco } from './db.js';
import { criarApp } from './app.js';
import { MIGRACOES } from './bancos.js';
import { abrirBanco as abrirBancoDe } from './db.js';
import { criarPonte } from './lib/ponte.js';
import { criarCofre } from './lib/cofre.js';
import { criarCripto } from './lib/cripto.js';
import { espelharCliente } from './lib/contratacoes.js';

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
  const { app } = criarApp({ db, plataforma, origens: [ORIGEM], ...(relogio && { relogio }), ponte, cofre, simulacaoWhatsapp: true, ...opcoes });
  const servidor = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;

  // Cliente HTTP com cookie próprio
  const novoJar = () => {
    let cookie = '';
    return async (metodo, caminho, corpo, tipo) => {
      const resp = await fetch(base + caminho, {
        method: metodo,
        headers: { 'Content-Type': tipo ?? 'application/json', Origin: ORIGEM, ...(cookie && { Cookie: cookie }) },
        body: corpo === undefined ? undefined : (Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo)),
      });
      const set = resp.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const bytes = Buffer.from(await resp.arrayBuffer());
      const texto = bytes.toString('utf8');
      const json = (resp.headers.get('content-type') || '').includes('json');
      return { status: resp.status, corpo: texto && json ? JSON.parse(texto) : null, texto, bytes, tipo: (resp.headers.get('content-type') || '').split(';')[0], cabecalhos: Object.fromEntries(resp.headers) };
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

  // Cookie de sessão de uma conta nova (para testes que chamam a API com fetch puro e precisam estar logados)
  const cookieDe = async (email) => {
    const cab = { 'Content-Type': 'application/json', Origin: ORIGEM };
    await fetch(base + '/api/cadastro', { method: 'POST', headers: cab, body: JSON.stringify({ nome: 'Ana Silva', email, senha: '12345678' }) });
    const r = await fetch(base + '/api/login', { method: 'POST', headers: cab, body: JSON.stringify({ email, senha: '12345678' }) });
    return r.headers.get('set-cookie').split(';')[0];
  };

  return { db, plataforma, ponte, app, novoUsuario, entrar, cookieDe, fechar: () => servidor.close(), base };
}

export const novoProduto = async (u, extra = {}) =>
  (await u('POST', '/api/produtos', { nome: 'Plano', valorCentavos: 2990, diasValidade: 30, ...extra })).corpo;

export const criarCliente = async (u, produto, extra = {}) =>
  (await u('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: produto.id, ...extra })).corpo;

// Muda o vencimento do cadastro e deixa o serviço-espelho acompanhar (como a tela faz); as métricas leem os serviços.
export const definirVencimento = (s, id, data) => {
  s.db.prepare('UPDATE clientes SET vencimento = ? WHERE id = ?').run(data, id);
  espelharCliente(s.db, id);
};
