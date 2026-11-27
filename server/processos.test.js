import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHAVES_DE_DADOS, CHAVES_DO_ADM, caminhoLegado, verificarAmbiente } from './config-processo.js';

// Testes com PROCESSOS REAIS: cada entrada é iniciada separadamente, com o ambiente que ela receberia em produção.

const RAIZ = import.meta.dirname;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'proc-'));
const CHAVE_BOA = Buffer.from('chave-somente-para-testes-0123456').toString('base64');

// Ambiente "limpo": o do teste sem NENHUMA chave de dados/ADM herdada, mais o que o caso pedir.
function ambiente(extra = {}) {
  const env = { ...process.env };
  for (const k of [...CHAVES_DE_DADOS, ...CHAVES_DO_ADM]) delete env[k];
  return { ...env, ...extra };
}

// Inicia uma entrada e espera por um padrão de saída (sobe) ou pelo término (recusa).
function iniciar(arquivo, env) {
  const proc = spawn(process.execPath, [arquivo], { cwd: RAIZ, env, stdio: 'pipe' });
  let saida = '';
  proc.stdout.on('data', (d) => { saida += d; });
  proc.stderr.on('data', (d) => { saida += d; });
  const pronto = (padrao) => new Promise((ok, falha) => {
    const t = setTimeout(() => falha(new Error(`timeout; saída:\n${saida}`)), 15000);
    const olhar = setInterval(() => { if (padrao.test(saida)) { clearTimeout(t); clearInterval(olhar); ok(saida); } }, 50);
    proc.on('exit', () => { clearTimeout(t); clearInterval(olhar); if (padrao.test(saida)) ok(saida); else falha(new Error(`saiu antes; saída:\n${saida}`)); });
  });
  // Espera o processo TERMINAR (caso de recusa). Se ele continuar vivo é porque subiu quando devia recusar:
  // mata e devolve codigo null, para o teste falhar em segundos em vez de ficar preso.
  const terminou = (ms = 8000) => new Promise((ok) => {
    if (proc.exitCode !== null) return ok({ codigo: proc.exitCode, saida });
    const t = setTimeout(() => { proc.kill(); ok({ codigo: null, saida: `NÃO TERMINOU em ${ms} ms (subiu quando devia recusar)
${saida}` }); }, ms);
    return proc.on('exit', (codigo) => { clearTimeout(t); ok({ codigo, saida }); });
  });
  const parar = () => new Promise((ok) => { if (proc.exitCode !== null) return ok(); proc.on('exit', ok); proc.kill(); });
  return { proc, pronto, terminou, parar, saida: () => saida };
}

// ---------- config: regras puras ----------

test('verificarAmbiente: adm recusa qualquer chave de dados/cofre; app/worker recusam a chave do ADM', () => {
  for (const k of CHAVES_DE_DADOS) {
    assert.throws(() => verificarAmbiente('adm', { [k]: 'x' }), new RegExp(k), k);
  }
  for (const proc of ['app', 'worker']) {
    for (const k of CHAVES_DO_ADM) assert.throws(() => verificarAmbiente(proc, { [k]: 'x' }), new RegExp(k), `${proc} ${k}`);
  }
  assert.doesNotThrow(() => verificarAmbiente('adm', { CHAVE_ADM: 'x' }));
  assert.doesNotThrow(() => verificarAmbiente('app', { CHAVE_DADOS: 'x', CHAVE_COFRE: 'y' }));
  assert.doesNotThrow(() => verificarAmbiente('adm', { CHAVE_DADOS: '' })); // vazia = ausente
});

test('caminhoLegado: só no local PADRÃO ou com DB_LEGADO explícito; com DB_DIR personalizado nunca toca no recarga.db', () => {
  const base = path.join(os.tmpdir(), 'servidor');
  assert.equal(caminhoLegado(base, {}), path.join(base, 'recarga.db'));                       // instalação padrão
  assert.equal(caminhoLegado(base, { DB_DIR: '/outra/pasta' }), null);                        // testes/scripts: NÃO adota
  assert.equal(caminhoLegado(base, { DB_DIR: 'dados' }), null);
  assert.equal(caminhoLegado(base, { DB_DIR: 'x', DB_LEGADO: 'antigo.db' }), path.join(base, 'antigo.db')); // explícito
});

// ---------- processo do Super ADM ----------

test('api-adm RECUSA subir se o ambiente tiver chave de dados/cofre (uma por vez)', async () => {
  for (const k of ['CHAVE_DADOS', 'CHAVE_MESTRA', 'CHAVE_COFRE', 'CHAVE_DADOS_ANTERIOR']) {
    const dir = tmp();
    const p = iniciar('index-adm.js', ambiente({ DB_DIR: dir, ADM_PORT: '0', [k]: CHAVE_BOA }));
    const { codigo, saida } = await p.terminou();
    assert.ok(codigo !== null && codigo !== 0, `${k}: ${saida}`);
    assert.match(saida, new RegExp(k), k);
    assert.deepEqual(fs.readdirSync(dir), [], `${k}: não deveria nem ter criado banco`);
  }
});

test('api-adm sobe só com a chave dele; responde /saude e NÃO tem rota de comprador (tudo 404 em JSON)', async () => {
  const dir = tmp();
  const p = iniciar('index-adm.js', ambiente({ DB_DIR: dir, ADM_PORT: '0', CHAVE_ADM: CHAVE_BOA }));
  try {
    const saida = await p.pronto(/API ADM rodando em http:\/\/localhost:(\d+)/);
    const base = `http://127.0.0.1:${/localhost:(\d+)/.exec(saida)[1]}`;

    const saude = await fetch(`${base}/api/adm/saude`);
    assert.equal(saude.status, 200);
    assert.deepEqual(await saude.json(), { ok: true, migracoes: { adm: 4, plataforma: 12 } });

    const rotasDeComprador = [
      ['GET', '/api/clientes'], ['POST', '/api/clientes'], ['GET', '/api/clientes/1'], ['DELETE', '/api/clientes/1'],
      ['GET', '/api/clientes/1/exportar'], ['POST', '/api/clientes/1/anonimizar'], ['POST', '/api/clientes/1/renovar'],
      ['GET', '/api/produtos'], ['POST', '/api/produtos'], ['GET', '/api/equipe'], ['POST', '/api/equipe'],
      ['GET', '/api/me'], ['POST', '/api/login'], ['POST', '/api/logout'], ['POST', '/api/cadastro'], ['GET', '/api/cadastro/modo'],
      ['POST', '/api/senha/esqueci'], ['POST', '/api/senha/redefinir'], ['POST', '/api/senha/alterar'],
      ['GET', '/api/whatsapp'], ['GET', '/api/whatsapp/qr'], ['GET', '/api/cofre'], ['GET', '/api/integracoes'], ['GET', '/api/templates'],
    ];
    for (const [metodo, caminho] of rotasDeComprador) {
      const r = await fetch(base + caminho, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: metodo === 'POST' ? '{}' : undefined });
      assert.equal(r.status, 404, `${metodo} ${caminho}`);
      assert.deepEqual(await r.json(), { erro: 'Rota não encontrada.' });
    }
    // cabeçalhos da API do Super ADM
    assert.equal(saude.headers.get('cache-control'), 'no-store');
    assert.equal(saude.headers.get('x-powered-by'), null);
    assert.match(saude.headers.get('content-security-policy'), /default-src 'none'/);

    // no disco: só os dois bancos dele
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort(), ['adm.db', 'plataforma.db']);
  } finally { await p.parar(); }
});

test('api-adm: JSON quebrado e corpo grande dão erro limpo, sem vazar caminho nem stack', async () => {
  const p = iniciar('index-adm.js', ambiente({ DB_DIR: tmp(), ADM_PORT: '0', CHAVE_ADM: CHAVE_BOA }));
  try {
    const base = `http://127.0.0.1:${/localhost:(\d+)/.exec(await p.pronto(/API ADM rodando em http:\/\/localhost:(\d+)/))[1]}`;
    const ruim = await fetch(`${base}/api/adm/saude`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":' });
    const texto = await ruim.text();
    assert.ok([400, 404].includes(ruim.status));
    assert.doesNotMatch(texto, /node_modules|\.js:\d+|[A-Z]:\\|body-parser/);
    const grande = await fetch(`${base}/api/adm/x`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(20000) }) });
    assert.equal(grande.status, 413);
  } finally { await p.parar(); }
});

// ---------- app e worker ----------

test('api-app e worker RECUSAM subir com a chave do Super ADM no ambiente', async () => {
  for (const arquivo of ['index.js', 'worker.js']) {
    const dir = tmp();
    const p = iniciar(arquivo, ambiente({ DB_DIR: dir, PORT: '0', CHAVE_DADOS: CHAVE_BOA, CHAVE_ADM: CHAVE_BOA }));
    const { codigo, saida } = await p.terminou();
    assert.ok(codigo !== null && codigo !== 0, `${arquivo}: ${saida}`);
    assert.match(saida, /CHAVE_ADM/, arquivo);
  }
});

test('worker sobe com privado.db e plataforma.db (nunca o adm.db), roda a reconciliação e encerra limpo', async () => {
  const dir = tmp();
  const p = iniciar('worker.js', ambiente({ DB_DIR: dir, CHAVE_DADOS: CHAVE_BOA }));
  try {
    await p.pronto(/Worker rodando/);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort(), ['plataforma.db', 'privado.db']);
  } finally { await p.parar(); }
});

test('api-app sobe, adota o banco legado como privado.db e cria as contas na plataforma', async () => {
  // Monta um "banco antigo" de verdade (uma conta admin num arquivo único) numa pasta TEMPORÁRIA
  const base = tmp();
  const dirDados = path.join(base, 'dados');
  const legado = path.join(base, 'recarga.db');
  const { DatabaseSync } = await import('node:sqlite');
  const { abrirBanco } = await import('./db.js');
  const db = abrirBanco(legado);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana Legado', 'ana@legado.com', 'h')").run();
  db.close();

  const p = iniciar('index.js', ambiente({ DB_DIR: dirDados, DB_LEGADO: legado, PORT: '0', CHAVE_DADOS: CHAVE_BOA }));
  try {
    await p.pronto(/API rodando em/);
  } finally { await p.parar(); }

  assert.ok(fs.existsSync(path.join(dirDados, 'privado.db')));
  assert.ok(!fs.existsSync(legado), 'o legado deveria ter sido renomeado');
  const plat = new DatabaseSync(path.join(dirDados, 'plataforma.db'));
  const contas = plat.prepare('SELECT id, nome, origem FROM contas').all().map((c) => ({ ...c }));
  plat.close();
  assert.deepEqual(contas, [{ id: 1, nome: 'Ana Legado', origem: 'legado' }]);
});
