import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chavesDoSelo, selar } from './lib/selo.js';
import { AAD_EVOLUTION, criarEvolutionGlobal, estadoEvolutionGlobal, publicarChavePublica, salvarEvolutionGlobal } from './lib/evolution-global.js';
import { abrirBancos } from './bancos.js';
import { SENHA, subirAdm } from './adm/teste-util.js';
import { criarEvolutionTeste } from './apoio-testes/evolution-falso.js';

// O1: o Super ADM configura a Evolution GLOBAL (endereço + API Key). A chave é selada com a chave pública da plataforma: o api-adm grava
// mas não lê; só o worker/app abrem. A verificação é uma chamada real (aqui, contra o Evolution FALSO dos testes, no mesmo protocolo).
const CHAVE_GLOBAL = 'chave-global-SECRETA-123456';
const novaChaveCofre = () => crypto.randomBytes(32).toString('base64');
const livre = (s) => s.adm.exec('DELETE FROM adm_tentativas');

async function ambiente({ publicar = true } = {}) {
  const s = await subirAdm({ permitirEvolutionLocal: true });
  const selo = chavesDoSelo(novaChaveCofre());
  if (publicar) publicarChavePublica(s.plataforma, selo);
  const { cliente } = await s.entrar();
  const confirma = (extra = {}) => { s.avancar(31_000); return { senha: SENHA, codigo: s.codigo(), ...extra }; };
  return { s, selo, c: cliente, confirma };
}

test('selo: só quem tem a CHAVE_COFRE abre; AAD, outra chave e adulteração falham', () => {
  const selo = chavesDoSelo(novaChaveCofre());
  const selado = selar(selo.publica, 'segredo', AAD_EVOLUTION);
  assert.match(selado, /^sx1\.[0-9a-f]{8}\./);
  assert.ok(!selado.includes('segredo'));
  assert.equal(selo.abrir(selado, AAD_EVOLUTION), 'segredo');
  assert.notEqual(selar(selo.publica, 'segredo', AAD_EVOLUTION), selado, 'chave efêmera: nunca o mesmo texto');
  assert.throws(() => selo.abrir(selado, 'outro:uso'));
  assert.throws(() => chavesDoSelo(novaChaveCofre()).abrir(selado, AAD_EVOLUTION));
  const b = Buffer.from(selado.split('.')[2], 'base64url');
  b[b.length - 1] ^= 1;
  assert.throws(() => selo.abrir(`sx1.${selo.kid}.${b.toString('base64url')}`, AAD_EVOLUTION));
  // a mesma CHAVE_COFRE gera sempre o mesmo par (app e worker concordam)
  const k = novaChaveCofre();
  assert.equal(chavesDoSelo(k).publica, chavesDoSelo(k).publica);
});

test('Super ADM: exige sessão e senha+código; grava selado; nenhuma resposta nem o banco têm a chave; tudo auditado', async () => {
  const { s, c, confirma } = await ambiente();
  try {
    const sem = s.novoCliente();
    assert.equal((await sem('GET', '/api/adm/integracoes/evolution')).status, 401);
    assert.equal((await sem('PUT', '/api/adm/integracoes/evolution', { url: 'http://127.0.0.1:8080', chave: CHAVE_GLOBAL })).status, 401);
    const vazio = await c('GET', '/api/adm/integracoes/evolution');
    assert.deepEqual([vazio.corpo.configurada, vazio.corpo.estado, vazio.corpo.sistemaPronto], [false, 'NAO_CONFIGURADO', true]);
    assert.equal((await c('PUT', '/api/adm/integracoes/evolution', { url: 'http://127.0.0.1:8080', chave: CHAVE_GLOBAL })).status, 401, 'sem senha e código');
    livre(s);
    const r = await c('PUT', '/api/adm/integracoes/evolution', { url: 'http://127.0.0.1:8080/', chave: CHAVE_GLOBAL, ...confirma() });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual([r.corpo.configurada, r.corpo.url, r.corpo.estado, r.corpo.verificando, r.corpo.versao], [true, 'http://127.0.0.1:8080', 'AGUARDANDO_VERIFICACAO', true, 1]);
    const tudo = JSON.stringify([r.corpo, (await c('GET', '/api/adm/integracoes/evolution')).corpo, s.plataforma.prepare('SELECT * FROM evolution_global').all(), s.plataforma.prepare('SELECT * FROM audit_log').all(), s.adm.prepare('SELECT * FROM adm_eventos_seguranca').all()]);
    assert.ok(!tudo.includes(CHAVE_GLOBAL) && !tudo.includes(CHAVE_GLOBAL.slice(-6)), 'a chave (nem o final dela) aparece em lugar nenhum');
    assert.ok(s.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'evolution_global_salva' AND ator = 'super_adm'").get());
    assert.ok(s.adm.prepare("SELECT 1 FROM adm_eventos_seguranca WHERE tipo = 'evolution_global_salva'").get());
    // remover: também com confirmação
    assert.equal((await c('DELETE', '/api/adm/integracoes/evolution', {})).status, 401);
    livre(s);
    const d = await c('DELETE', '/api/adm/integracoes/evolution', confirma());
    assert.deepEqual([d.status, d.corpo.removida, d.corpo.configurada], [200, true, false]);
    assert.ok(s.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'evolution_global_removida'").get());
  } finally { s.fechar(); }
});

test('Super ADM: validação do endereço e da chave; sem a chave pública do sistema, responde 409 (nada é gravado em claro)', async () => {
  const { s, c, confirma } = await ambiente({ publicar: false });
  try {
    const r = await c('PUT', '/api/adm/integracoes/evolution', { url: 'https://evolution.exemplo.com', chave: CHAVE_GLOBAL, ...confirma() });
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /Inicie o sistema/);
    assert.equal(s.plataforma.prepare('SELECT count(*) AS n FROM evolution_global').get().n, 0);
  } finally { s.fechar(); }
  const plataforma = abrirBancos({ dir: ':memory:', processo: 'adm' }).plataforma;
  publicarChavePublica(plataforma, chavesDoSelo(novaChaveCofre()));
  assert.throws(() => salvarEvolutionGlobal(plataforma, { url: 'http://evolution.exemplo.com', chave: CHAVE_GLOBAL }), /https/, 'http só em desenvolvimento local');
  assert.throws(() => salvarEvolutionGlobal(plataforma, { url: 'https://user:senha@evo.exemplo.com', chave: CHAVE_GLOBAL }), /usuário ou senha/);
  assert.throws(() => salvarEvolutionGlobal(plataforma, { url: 'https://evo.exemplo.com', chave: 'curta' }), /API Key inválida/);
  assert.throws(() => salvarEvolutionGlobal(plataforma, { url: 'https://evo.exemplo.com', chave: 'com espaco no meio' }), /API Key inválida/);
});

test('worker: verificação REAL — OK com a chave global, recusa com outra, indisponível com o serviço fora; a resposta da Evolution não é guardada', async () => {
  const evo = criarEvolutionTeste({ chaveGlobal: CHAVE_GLOBAL, autoConectarMs: 0 });
  const porta = await evo.iniciar(0);
  const { s, selo, c, confirma } = await ambiente();
  try {
    const global = criarEvolutionGlobal({ plataforma: s.plataforma, selo, permitirLocal: true, relogio: () => s.relogio.agora });
    assert.equal(await global.verificarPendente(), null, 'nada pedido, nada feito');
    await c('PUT', '/api/adm/integracoes/evolution', { url: `http://127.0.0.1:${porta}`, chave: CHAVE_GLOBAL, ...confirma() });
    assert.equal((await global.verificarPendente()).estado, 'OK');
    let e = (await c('GET', '/api/adm/integracoes/evolution')).corpo;
    assert.deepEqual([e.estado, e.verificando, typeof e.verificadaEm], ['OK', false, 'string']);
    assert.ok(!JSON.stringify(s.plataforma.prepare('SELECT * FROM evolution_global').all()).includes('NAO-DEVE-SER-GUARDADO'));
    assert.ok(s.plataforma.prepare("SELECT 1 FROM audit_log WHERE acao = 'evolution_global_verificada' AND ator = 'sistema'").get());
    assert.equal(await global.verificarPendente(), null, 'só verifica de novo quando pedirem');

    await c('PUT', '/api/adm/integracoes/evolution', { url: `http://127.0.0.1:${porta}`, chave: 'outra-chave-qualquer-999', ...confirma() });
    assert.equal((await global.verificarPendente()).estado, 'CREDENCIAL_RECUSADA');

    await c('PUT', '/api/adm/integracoes/evolution', { url: `http://127.0.0.1:${porta}`, chave: CHAVE_GLOBAL, ...confirma() });
    await evo.parar();
    assert.equal((await c('POST', '/api/adm/integracoes/evolution/verificar', {})).corpo.verificando, true);
    assert.equal((await global.verificarPendente()).estado, 'INDISPONIVEL');
    e = (await c('GET', '/api/adm/integracoes/evolution')).corpo;
    assert.equal(e.estado, 'INDISPONIVEL');
  } finally { s.fechar(); await evo.parar(); }
});

test('worker: sem liberação local, endereço interno é RECUSADO na hora da chamada (anti-SSRF)', async () => {
  const { plataforma } = abrirBancos({ dir: ':memory:', processo: 'adm' });
  const selo = chavesDoSelo(novaChaveCofre());
  publicarChavePublica(plataforma, selo);
  salvarEvolutionGlobal(plataforma, { url: 'https://evo.exemplo.com', chave: CHAVE_GLOBAL });
  const global = criarEvolutionGlobal({ plataforma, selo, resolver: async () => [{ address: '10.0.0.5', family: 4 }] });
  assert.equal((await global.verificarPendente()).estado, 'ENDERECO_RECUSADO');
});

test('adulteração: trocar só o endereço gravado (sem a chave) NÃO redireciona a chave; outra CHAVE_COFRE pede para salvar de novo', async () => {
  const { plataforma } = abrirBancos({ dir: ':memory:', processo: 'adm' });
  const selo = chavesDoSelo(novaChaveCofre());
  publicarChavePublica(plataforma, selo);
  salvarEvolutionGlobal(plataforma, { url: 'https://evo.exemplo.com', chave: CHAVE_GLOBAL });
  const chamadas = [];
  const http = async (p) => { chamadas.push(p); return { status: 200, json: [] }; };
  plataforma.prepare("UPDATE evolution_global SET url = 'https://atacante.exemplo.com'").run();
  const global = criarEvolutionGlobal({ plataforma, selo, http });
  assert.equal((await global.verificarPendente()).estado, 'CHAVE_TROCADA');
  await assert.rejects(global.usar(async () => 'nunca'), /não confere|Salve/);
  assert.equal(chamadas.length, 0, 'nenhuma chamada saiu');
  // outra chave do cofre (rotação): o selo antigo não abre
  plataforma.prepare("UPDATE evolution_global SET url = 'https://evo.exemplo.com', verificacao_pedida_em = '2026-01-01'").run();
  assert.equal((await criarEvolutionGlobal({ plataforma, selo: chavesDoSelo(novaChaveCofre()), http }).verificarPendente()).estado, 'CHAVE_TROCADA');
  // com a chave certa: usar() entrega a chave só dentro do callback e a chamada leva o cabeçalho apikey
  await global.usar(({ base, chamar }) => { assert.equal(base, 'https://evo.exemplo.com'); return chamar('GET', '/instance/fetchInstances'); });
  assert.equal(chamadas.at(-1).cabecalhos.apikey, CHAVE_GLOBAL);
});

test('corrida: se o Super ADM salva outra versão durante a verificação, o resultado antigo não sobrescreve o novo', async () => {
  const { plataforma } = abrirBancos({ dir: ':memory:', processo: 'adm' });
  const selo = chavesDoSelo(novaChaveCofre());
  publicarChavePublica(plataforma, selo);
  salvarEvolutionGlobal(plataforma, { url: 'https://evo.exemplo.com', chave: CHAVE_GLOBAL });
  const http = async () => { salvarEvolutionGlobal(plataforma, { url: 'https://evo2.exemplo.com', chave: CHAVE_GLOBAL }); return { status: 200, json: [] }; };
  await criarEvolutionGlobal({ plataforma, selo, http }).verificarPendente();
  const e = estadoEvolutionGlobal(plataforma);
  assert.deepEqual([e.versao, e.url, e.estado, e.verificando], [2, 'https://evo2.exemplo.com', 'AGUARDANDO_VERIFICACAO', true]);
});

test('isolamento: o processo do Super ADM nunca importa quem ABRE o selo (chavesDoSelo / criarEvolutionGlobal)', () => {
  const base = import.meta.dirname;
  const arquivos = ['app-adm.js', 'index-adm.js', ...fs.readdirSync(path.join(base, 'adm')).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).map((f) => path.join('adm', f))];
  for (const f of arquivos) {
    const t = fs.readFileSync(path.join(base, f), 'utf8');
    assert.ok(!/chavesDoSelo|criarEvolutionGlobal|carregarChaveCofre/.test(t), f);
  }
});
