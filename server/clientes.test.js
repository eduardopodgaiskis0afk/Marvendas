import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { criarApp } from './app.js';
import { validarCliente } from './routes/clientes.js';
import { hoje, somarDias } from './lib/datas.js';

const ORIGEM = 'http://localhost:5173';

async function subir() {
  const db = abrirBanco(':memory:');
  const { app } = criarApp({ db, origens: [ORIGEM] });
  const servidor = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;

  const novoUsuario = async (email) => {
    let cookie = '';
    const chamar = async (metodo, caminho, corpo) => {
      const resp = await fetch(base + caminho, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', Origin: ORIGEM, ...(cookie && { Cookie: cookie }) },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const set = resp.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const texto = await resp.text();
      return { status: resp.status, corpo: texto ? JSON.parse(texto) : null };
    };
    await chamar('POST', '/api/cadastro', { nome: 'Ana Silva', email, senha: '12345678' });
    await chamar('POST', '/api/login', { email, senha: '12345678' });
    return chamar;
  };
  return { db, novoUsuario, fechar: () => servidor.close(), base };
}

const novoProduto = async (u, extra = {}) =>
  (await u('POST', '/api/produtos', { nome: 'Plano', valorCentavos: 2990, diasValidade: 30, ...extra })).corpo;

test('validarCliente: aceita válido; rejeita nome, contato e produto ruins', () => {
  assert.ok(validarCliente({ nome: 'Bia', contato: '(11) 91234-5678', produtoId: 1 }).dados);
  assert.ok(validarCliente({ nome: 'Bia', produtoId: 1 }).dados); // contato opcional
  const ruins = [
    { nome: '', produtoId: 1 }, { nome: '  ', produtoId: 1 }, { nome: 'a'.repeat(101), produtoId: 1 }, { nome: 5, produtoId: 1 },
    { nome: 'Bia', contato: 'abc', produtoId: 1 }, { nome: 'Bia', contato: 123, produtoId: 1 },
    { nome: 'Bia' }, { nome: 'Bia', produtoId: '1' }, { nome: 'Bia', produtoId: 0 }, { nome: 'Bia', produtoId: 1.5 }, null,
  ];
  for (const r of ruins) assert.ok(validarCliente(r).erro, JSON.stringify(r));
});

test('sem login → 401 em todas as rotas', async () => {
  const s = await subir();
  for (const [m, c] of [['GET', '/api/clientes'], ['POST', '/api/clientes'], ['PUT', '/api/clientes/1'], ['DELETE', '/api/clientes/1']]) {
    const r = await fetch(s.base + c, { method: m, headers: { 'Content-Type': 'application/json' }, body: m === 'POST' || m === 'PUT' ? '{}' : undefined });
    assert.equal(r.status, 401, `${m} ${c}`);
  }
  s.fechar();
});

test('criar: telefone vira E.164, vencimento é calculado no servidor, id vem do banco', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana);

  const r = await ana('POST', '/api/clientes', { nome: ' Bia Souza ', contato: '(11) 91234-5678', produtoId: prod.id });
  assert.equal(r.status, 201);
  assert.equal(r.corpo.nome, 'Bia Souza');
  assert.equal(r.corpo.contato, '+5511912345678');
  assert.equal(r.corpo.produtoId, prod.id);
  assert.equal(r.corpo.vencimento, somarDias(hoje(), 30));
  assert.equal(r.corpo.renovadoEm, null);
  assert.match(r.corpo.criadoEm, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

  // ids sequenciais do banco, nunca colidem em criação rápida
  const outros = await Promise.all([1, 2, 3, 4, 5].map((n) => ana('POST', '/api/clientes', { nome: `Cliente ${n} X`, produtoId: prod.id })));
  const ids = new Set([r.corpo.id, ...outros.map((o) => o.corpo.id)]);
  assert.equal(ids.size, 6);
  s.fechar();
});

test('vencimento: só o campo "vencimento" (válido) do admin vale; outros nomes são ignorados; sem ele o servidor calcula', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana);
  const r = await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: prod.id, dataVencimento: '2099-01-01' });
  assert.equal(r.corpo.vencimento, somarDias(hoje(), 30));
  const m = await ana('POST', '/api/clientes', { nome: 'Caio', produtoId: prod.id, vencimento: '2099-01-01' });
  assert.equal(m.corpo.vencimento, '2099-01-01');
  s.fechar();
});

test('produto sem validade → vencimento null', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana, { diasValidade: null });
  const r = await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: prod.id });
  assert.equal(r.corpo.vencimento, null);
  assert.equal(r.corpo.contato, null);
  s.fechar();
});

test('listar: só clientes do dono, mais novo primeiro, e sobrevive no banco', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana);
  await ana('POST', '/api/clientes', { nome: 'Primeiro X', produtoId: prod.id });
  await ana('POST', '/api/clientes', { nome: 'Segundo X', produtoId: prod.id });
  const lista = (await ana('GET', '/api/clientes')).corpo;
  assert.deepEqual(lista.map((c) => c.nome), ['Segundo X', 'Primeiro X']);
  assert.equal(s.db.prepare('SELECT count(*) n FROM clientes').get().n, 2);
  s.fechar();
});

test('editar: nome/contato mantêm vencimento; trocar de produto recalcula', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const p30 = await novoProduto(ana);
  const p90 = await novoProduto(ana, { nome: 'Trimestral', diasValidade: 90 });
  const { corpo: c } = await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: p30.id });

  s.db.prepare("UPDATE clientes SET vencimento = '2026-01-15' WHERE id = ?").run(c.id); // simula cliente antigo
  const e1 = await ana('PUT', `/api/clientes/${c.id}`, { nome: 'Bia S. Souza', contato: 'bia@x.com', produtoId: p30.id });
  assert.equal(e1.status, 200);
  assert.equal(e1.corpo.contato, 'bia@x.com');
  assert.equal(e1.corpo.vencimento, '2026-01-15'); // mesmo produto: não mexe

  const e2 = await ana('PUT', `/api/clientes/${c.id}`, { nome: 'Bia S. Souza', produtoId: p90.id });
  assert.equal(e2.corpo.vencimento, somarDias(hoje(), 90)); // trocou: recomeça de hoje
  assert.equal(e2.corpo.contato, null);
  s.fechar();
});

test('produto inexistente, arquivado ou de outro usuário → 400', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const bia = await s.novoUsuario('bia@b.com');
  const pAna = await novoProduto(ana);
  const pBia = await novoProduto(bia);
  const arquivado = await novoProduto(ana, { nome: 'Velho' });
  await ana('DELETE', `/api/produtos/${arquivado.id}`);

  for (const produtoId of [9999, pBia.id, arquivado.id]) {
    const r = await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId });
    assert.equal(r.status, 400, `produtoId ${produtoId}`);
  }
  assert.equal(s.db.prepare('SELECT count(*) n FROM clientes').get().n, 0);

  // editar também não pode apontar para produto alheio
  const { corpo: c } = await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: pAna.id });
  assert.equal((await ana('PUT', `/api/clientes/${c.id}`, { nome: 'Bia Souza', produtoId: pBia.id })).status, 400);
  s.fechar();
});

test('cliente cujo produto foi arquivado continua editável sem trocar de produto', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana);
  const { corpo: c } = await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: prod.id });
  await ana('DELETE', `/api/produtos/${prod.id}`);
  const e = await ana('PUT', `/api/clientes/${c.id}`, { nome: 'Bia Nova', produtoId: prod.id });
  assert.equal(e.status, 200);
  assert.equal(e.corpo.nome, 'Bia Nova');
  s.fechar();
});

test('remover é exclusão lógica: some da lista, continua no banco, 2ª vez dá 404', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana);
  const { corpo: c } = await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: prod.id });
  assert.equal((await ana('DELETE', `/api/clientes/${c.id}`)).status, 204);
  assert.deepEqual((await ana('GET', '/api/clientes')).corpo, []);
  assert.equal(s.db.prepare('SELECT count(*) n FROM clientes WHERE excluido_em IS NOT NULL').get().n, 1);
  assert.equal((await ana('DELETE', `/api/clientes/${c.id}`)).status, 404);
  assert.equal((await ana('PUT', `/api/clientes/${c.id}`, { nome: 'Bia Souza', produtoId: prod.id })).status, 404);
  s.fechar();
});

test('excluir cliente não quebra as cobranças dele', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const prod = await novoProduto(ana);
  const { corpo: c } = await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: prod.id });
  s.db.prepare("INSERT INTO cobrancas (owner_id, cliente_id, produto_id, valor_centavos, vencimento_ref) VALUES (1, ?, ?, 2990, '2026-12-01')").run(c.id, prod.id);
  assert.equal((await ana('DELETE', `/api/clientes/${c.id}`)).status, 204);
  assert.equal(s.db.prepare('SELECT count(*) n FROM cobrancas').get().n, 1);
  s.fechar();
});

test('anti-IDOR: usuário B não vê, edita nem remove cliente de A (404)', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const bia = await s.novoUsuario('bia@b.com');
  const pBia = await novoProduto(bia);
  const pAna = await novoProduto(ana);
  const { corpo: c } = await ana('POST', '/api/clientes', { nome: 'Cliente da Ana', produtoId: pAna.id });

  assert.deepEqual((await bia('GET', '/api/clientes')).corpo, []);
  assert.equal((await bia('PUT', `/api/clientes/${c.id}`, { nome: 'Hack Hack', produtoId: pBia.id })).status, 404);
  assert.equal((await bia('DELETE', `/api/clientes/${c.id}`)).status, 404);
  const intacto = s.db.prepare('SELECT nome, excluido_em FROM clientes WHERE id = ?').get(c.id);
  assert.deepEqual({ ...intacto }, { nome: 'Cliente da Ana', excluido_em: null });
  s.fechar();
});

test('o dono vem da sessão e id inválido → 404', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  await s.novoUsuario('bia@b.com');
  const prod = await novoProduto(ana);
  await ana('POST', '/api/clientes', { nome: 'Bia Souza', produtoId: prod.id, owner_id: 2 });
  assert.equal(s.db.prepare('SELECT owner_id FROM clientes').get().owner_id, 1);
  for (const id of ['abc', '-1', '1.5', '999999', '1;DROP TABLE clientes']) {
    assert.equal((await ana('DELETE', `/api/clientes/${encodeURIComponent(id)}`)).status, 404, id);
  }
  assert.ok(s.db.prepare("SELECT name FROM sqlite_master WHERE name='clientes'").get());
  s.fechar();
});
