import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { criarApp } from './app.js';
import { validarProduto } from './routes/produtos.js';

const ORIGEM = 'http://localhost:5173';

// Cliente HTTP de teste: cada "usuario" tem o seu próprio cookie.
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

const plano = { nome: 'Plano Turbo', valorCentavos: 2990, diasValidade: 30 };

test('validarProduto: aceita válido e rejeita valores perigosos', () => {
  assert.ok(validarProduto(plano).dados);
  assert.ok(validarProduto({ nome: 'X', valorCentavos: 0, diasValidade: null }).dados);
  assert.ok(validarProduto({ nome: 'X', valorCentavos: 100 }).dados); // sem validade
  const ruins = [
    { ...plano, nome: '' }, { ...plano, nome: '   ' }, { ...plano, nome: 'a'.repeat(81) }, { ...plano, nome: 5 },
    { ...plano, valorCentavos: -1 }, { ...plano, valorCentavos: 29.9 }, { ...plano, valorCentavos: '2990' },
    { ...plano, valorCentavos: NaN }, { ...plano, valorCentavos: Infinity }, { ...plano, valorCentavos: 100_000_000 },
    { ...plano, diasValidade: 0 }, { ...plano, diasValidade: -5 }, { ...plano, diasValidade: 1.5 },
    { ...plano, diasValidade: 3651 }, { ...plano, diasValidade: '30' }, null, undefined,
  ];
  for (const r of ruins) assert.ok(validarProduto(r).erro, `deveria rejeitar ${JSON.stringify(r)}`);
});

test('sem login → 401 em todas as rotas', async () => {
  const s = await subir();
  for (const [m, c] of [['GET', '/api/produtos'], ['POST', '/api/produtos'], ['PUT', '/api/produtos/1'], ['DELETE', '/api/produtos/1']]) {
    const r = await fetch(s.base + c, { method: m, headers: { 'Content-Type': 'application/json' }, body: m === 'POST' || m === 'PUT' ? '{}' : undefined });
    assert.equal(r.status, 401, `${m} ${c}`);
  }
  s.fechar();
});

test('criar, listar, editar e remover — e os dados persistem no banco', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');

  const criado = await ana('POST', '/api/produtos', plano);
  assert.equal(criado.status, 201);
  assert.deepEqual(criado.corpo, { id: criado.corpo.id, ...plano, modalidadePadrao: null, diaFixoPadrao: null, intervaloPadrao: null, limiteTelas: null, temImagem: false, clientes: 0, receitaCentavos: 0, custos: [], custoTotalCentavos: 0, lucroEstimadoCentavos: plano.valorCentavos, margemPercentual: plano.valorCentavos > 0 ? 100 : null });

  await ana('POST', '/api/produtos', { nome: 'Sem validade', valorCentavos: 500 });
  const lista = await ana('GET', '/api/produtos');
  assert.equal(lista.corpo.length, 2);
  assert.equal(lista.corpo[0].nome, 'Sem validade'); // mais novo primeiro
  assert.equal(lista.corpo[0].diasValidade, null);

  const editado = await ana('PUT', `/api/produtos/${criado.corpo.id}`, { nome: 'Turbo 2', valorCentavos: 3990, diasValidade: 15 });
  assert.equal(editado.status, 200);
  assert.equal(editado.corpo.valorCentavos, 3990);

  assert.equal((await ana('DELETE', `/api/produtos/${criado.corpo.id}`)).status, 204);
  assert.equal((await ana('GET', '/api/produtos')).corpo.length, 1);
  // arquivado, não apagado: histórico continua íntegro
  assert.equal(s.db.prepare('SELECT count(*) n FROM produtos').get().n, 2);
  assert.equal((await ana('DELETE', `/api/produtos/${criado.corpo.id}`)).status, 404); // já removido
  s.fechar();
});

test('valor é guardado como inteiro em centavos', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  await ana('POST', '/api/produtos', plano);
  const linha = s.db.prepare('SELECT valor_centavos, typeof(valor_centavos) t FROM produtos').get();
  assert.deepEqual({ ...linha }, { valor_centavos: 2990, t: 'integer' });
  s.fechar();
});

test('entrada inválida → 400 e nada é gravado', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  for (const corpo of [{ ...plano, valorCentavos: -5 }, { ...plano, valorCentavos: 29.9 }, { ...plano, nome: '' }, { ...plano, diasValidade: 0 }]) {
    assert.equal((await ana('POST', '/api/produtos', corpo)).status, 400);
  }
  assert.equal(s.db.prepare('SELECT count(*) n FROM produtos').get().n, 0);
  s.fechar();
});

test('anti-IDOR: usuário B não vê, edita nem remove produto de A (404)', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  const bia = await s.novoUsuario('bia@b.com');
  const { corpo: p } = await ana('POST', '/api/produtos', plano);

  assert.deepEqual((await bia('GET', '/api/produtos')).corpo, []);
  assert.equal((await bia('PUT', `/api/produtos/${p.id}`, { nome: 'Hack', valorCentavos: 1 })).status, 404);
  assert.equal((await bia('DELETE', `/api/produtos/${p.id}`)).status, 404);

  const intacto = s.db.prepare('SELECT nome, valor_centavos, arquivado_em FROM produtos WHERE id = ?').get(p.id);
  assert.deepEqual({ ...intacto }, { nome: 'Plano Turbo', valor_centavos: 2990, arquivado_em: null });
  s.fechar();
});

test('o dono vem da sessão: owner_id enviado no corpo é ignorado', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  await s.novoUsuario('bia@b.com');
  await ana('POST', '/api/produtos', { ...plano, owner_id: 2, ownerId: 2 });
  const dono = s.db.prepare('SELECT u.email FROM produtos p JOIN usuarios u ON u.id = p.owner_id').get();
  assert.equal(dono.email, 'ana@b.com');
  s.fechar();
});

test('id inválido ou inexistente → 404, sem erro 500', async () => {
  const s = await subir();
  const ana = await s.novoUsuario('ana@b.com');
  for (const id of ['abc', '-1', '1.5', '999999', "1;DROP TABLE produtos", '99999999999999999999']) {
    const r = await ana('DELETE', `/api/produtos/${encodeURIComponent(id)}`);
    assert.equal(r.status, 404, id);
  }
  assert.ok(s.db.prepare("SELECT name FROM sqlite_master WHERE name='produtos'").get());
  s.fechar();
});
