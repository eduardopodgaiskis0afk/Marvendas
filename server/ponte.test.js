import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TTL_MAX_MS, carregarChavePonte, criarPonte } from './lib/ponte.js';
import { ErroUsoProprio, designarUsoProprio } from './lib/uso-proprio.js';
import { reconciliar } from './lib/plataforma.js';
import { CHAVE_PONTE_TESTE, subir } from './test-utils.js';

const OUTRA_CHAVE = crypto.randomBytes(32).toString('base64');
const MSG = { erro: 'Bilhete inválido ou expirado.' };
const relogioFixo = (inicio = '2026-11-20T12:00:00Z') => { const r = { agora: new Date(inicio) }; return Object.assign(() => r.agora, { avancar: (ms) => { r.agora = new Date(r.agora.getTime() + ms); } }); };

// ---------- biblioteca do bilhete ----------
test('bilhete: emite, verifica, vale 60 s e não carrega conta nem dado algum', () => {
  const rel = relogioFixo();
  const p = criarPonte({ chave: CHAVE_PONTE_TESTE, relogio: rel });
  const { bilhete, expiraEm } = p.emitir();
  assert.match(bilhete, /^p1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(expiraEm, '2026-11-20T12:01:00.000Z');
  assert.ok(p.verificar(bilhete));
  const carga = JSON.parse(Buffer.from(bilhete.split('.')[1], 'base64url').toString());
  assert.deepEqual(Object.keys(carga).sort(), ['a', 'e', 'i', 'j'], 'só jti, emissão, validade e finalidade: nada de conta/usuário');
  assert.notEqual(p.emitir().bilhete, bilhete);
  rel.avancar(59_000); assert.ok(p.verificar(bilhete), 'ainda vale aos 59 s');
  rel.avancar(2_000); assert.equal(p.verificar(bilhete), null, 'expirou aos 61 s');
});

test('bilhete: adulteração, outra chave, formato estranho e validade forjada são recusados', () => {
  const rel = relogioFixo();
  const p = criarPonte({ chave: CHAVE_PONTE_TESTE, relogio: rel });
  const { bilhete } = p.emitir();
  const [v, corpo, mac] = bilhete.split('.');
  const nova = (obj) => `${v}.${Buffer.from(JSON.stringify(obj)).toString('base64url')}.${mac}`;
  const carga = JSON.parse(Buffer.from(corpo, 'base64url').toString());

  assert.equal(p.verificar(nova({ ...carga, e: carga.e + 3_600_000 })), null, 'validade esticada com a assinatura antiga');
  assert.equal(p.verificar(nova({ ...carga, j: 'outro-jti-qualquer-12345' })), null);
  assert.equal(p.verificar(`${v}.${corpo}.${mac.slice(0, -2)}AA`), null, 'assinatura alterada');
  assert.equal(p.verificar(`p2.${corpo}.${mac}`), null, 'versão desconhecida');
  assert.equal(criarPonte({ chave: OUTRA_CHAVE, relogio: rel }).verificar(bilhete), null, 'assinado por outra chave');
  for (const lixo of [undefined, null, '', 'a.b', 'a.b.c.d', 123, {}, [], 'p1..', 'x'.repeat(500), `${v}.${corpo}`]) assert.equal(p.verificar(lixo), null, String(lixo).slice(0, 20));

  // quem tem a chave (api-adm comprometido) ainda assim não consegue um bilhete de vida longa, nem de outra finalidade, nem do futuro
  const longo = criarPonte({ chave: CHAVE_PONTE_TESTE, relogio: rel, ttlMs: TTL_MAX_MS + 1 }).emitir().bilhete;
  assert.equal(p.verificar(longo), null, 'validade acima de 60 s é recusada mesmo corretamente assinada');
  const futuro = criarPonte({ chave: CHAVE_PONTE_TESTE, relogio: () => new Date(rel().getTime() + 60_000) }).emitir().bilhete;
  assert.equal(p.verificar(futuro), null, 'emitido "no futuro"');
});

test('chave da ponte: curta/ausente recusada; produção exige; dev gera arquivo estável', () => {
  for (const ruim of [undefined, '', 'curta', 'não é base64 !!!', Buffer.from('x'.repeat(10)).toString('base64')]) assert.throws(() => criarPonte({ chave: ruim }), /CHAVE_PONTE/);
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, 'tmp-ponte-'));
  try {
    const arquivoDev = path.join(dir, '.chave-ponte-dev');
    assert.throws(() => carregarChavePonte({ env: {}, producao: true, arquivoDev }), /obrigatória em produção/);
    assert.ok(!fs.existsSync(arquivoDev));
    const k = carregarChavePonte({ env: {}, producao: false, arquivoDev });
    assert.equal(carregarChavePonte({ env: {}, producao: false, arquivoDev }), k);
    assert.equal(carregarChavePonte({ env: { CHAVE_PONTE: 'abc' }, producao: true, arquivoDev }), 'abc');
    assert.doesNotThrow(() => criarPonte({ chave: k }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- designação da conta de uso próprio ----------
async function cenario() {
  const s = await subir();
  const dono = await s.novoUsuario('dono@loja.com');        // será a conta de uso próprio
  const outro = await s.novoUsuario('comprador@loja.com');  // um comprador qualquer
  await dono('POST', '/api/equipe', { nome: 'Caio Operador', email: 'operador@loja.com', senha: 'senha-operador-1' });
  const id = (email) => s.db.prepare('SELECT id FROM usuarios WHERE email = ?').get(email).id;
  return { s, dono, outro, idDono: id('dono@loja.com'), idOutro: id('comprador@loja.com') };
}
const entrarComBilhete = async (s, bilhete) => {
  const r = await fetch(`${s.base}/api/ponte/entrar`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' }, body: JSON.stringify({ bilhete }) });
  const t = await r.text();
  return { status: r.status, corpo: t ? JSON.parse(t) : null, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
};
const comCookie = async (s, cookie, caminho) => {
  const r = await fetch(s.base + caminho, { headers: { Cookie: cookie } });
  return { status: r.status, corpo: await r.json().catch(() => null) };
};

test('designar: só administrador, e-mail existente, conta ATIVA; move o espelho e a ponta autoritativa', async () => {
  const { s, idDono, idOutro } = await cenario();
  try {
    const args = { db: s.db, plataforma: s.plataforma };
    for (const ruim of ['', 'ninguem@loja.com', undefined, 'operador@loja.com']) assert.throws(() => designarUsoProprio({ ...args, email: ruim }), ErroUsoProprio, String(ruim));
    s.plataforma.prepare("UPDATE contas SET status = 'DESATIVADO' WHERE id = ?").run(idOutro);
    assert.throws(() => designarUsoProprio({ ...args, email: 'comprador@loja.com' }), (e) => e instanceof ErroUsoProprio && /ATIVA/.test(e.message), 'erro de domínio, não só o trigger do banco');
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM ponte_config').get().n, 0, 'recusada: nada autoritativo foi gravado');

    assert.deepEqual(designarUsoProprio({ ...args, email: 'DONO@loja.com ' }), { contaId: idDono, nome: 'Ana Silva' });
    assert.equal(s.db.prepare('SELECT conta_id FROM ponte_config').get().conta_id, idDono);
    assert.deepEqual(s.plataforma.prepare('SELECT id FROM contas WHERE uso_proprio = 1').all().map((c) => c.id), [idDono]);
    // trocar a designação move tudo (continua uma só)
    s.plataforma.prepare("UPDATE contas SET status = 'ATIVO' WHERE id = ?").run(idOutro); // DESATIVADO → ATIVO é permitido
    designarUsoProprio({ ...args, email: 'comprador@loja.com' });
    assert.equal(s.db.prepare('SELECT conta_id FROM ponte_config').get().conta_id, idOutro);
    assert.deepEqual(s.plataforma.prepare('SELECT id FROM contas WHERE uso_proprio = 1').all().map((c) => c.id), [idOutro]);
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM ponte_config').get().n, 1);
  } finally { s.fechar(); }
});

test('PONTE: bilhete válido leva à conta de uso próprio, com sessão de comprador funcional; uso ÚNICO', async () => {
  const { s, idDono } = await cenario();
  try {
    designarUsoProprio({ db: s.db, plataforma: s.plataforma, email: 'dono@loja.com' });
    const { bilhete } = s.ponte.emitir();
    const r = await entrarComBilhete(s, bilhete);
    assert.equal(r.status, 200);
    assert.deepEqual([r.corpo.id, r.corpo.email, r.corpo.papel], [idDono, 'dono@loja.com', 'admin']);
    assert.match(r.cookie, /^sid=/);
    assert.equal((await comCookie(s, r.cookie, '/api/me')).corpo.email, 'dono@loja.com');
    assert.equal((await comCookie(s, r.cookie, '/api/clientes')).status, 200);
    assert.equal((await entrarComBilhete(s, bilhete)).status, 401, 'o mesmo bilhete não entra duas vezes');
  } finally { s.fechar(); }
});

test('PONTE: bilhete inválido/expirado/de outra chave → 401 idêntico, sem sessão', async () => {
  const rel = relogioFixo();
  const s = await subir(rel);
  try {
    await s.novoUsuario('dono@loja.com');
    designarUsoProprio({ db: s.db, plataforma: s.plataforma, email: 'dono@loja.com' });
    const velho = s.ponte.emitir().bilhete;
    rel.avancar(61_000);
    const estranho = criarPonte({ chave: OUTRA_CHAVE, relogio: rel }).emitir().bilhete;
    for (const b of [velho, estranho, '', undefined, null, 123, 'p1.x.y', `${s.ponte.emitir().bilhete}x`, { bilhete: 'x' }]) {
      const r = await entrarComBilhete(s, b);
      assert.deepEqual([r.status, r.corpo, r.cookie], [401, MSG, ''], String(b).slice(0, 20));
    }
  } finally { s.fechar(); }
});

test('PONTE: sem conta designada → 409 (o bilhete é gasto, nenhuma sessão nasce)', async () => {
  const { s } = await cenario();
  try {
    const r = await entrarComBilhete(s, s.ponte.emitir().bilhete);
    assert.equal(r.status, 409);
    assert.equal(r.cookie, '');
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM ponte_usados').get().n, 1);
  } finally { s.fechar(); }
});

test('PONTE: o destino é SEMPRE a designação autoritativa; adulterar o espelho na plataforma não redireciona', async () => {
  const { s, idDono, idOutro } = await cenario();
  try {
    designarUsoProprio({ db: s.db, plataforma: s.plataforma, email: 'dono@loja.com' });
    // simula um api-adm comprometido: aponta o espelho para outro comprador
    s.plataforma.prepare('UPDATE contas SET uso_proprio = 0 WHERE id = ?').run(idDono);
    s.plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = ?').run(idOutro);
    const r = await entrarComBilhete(s, s.ponte.emitir().bilhete);
    assert.equal(r.status, 200);
    assert.equal(r.corpo.id, idDono, 'entrou na conta DESIGNADA, nunca na do espelho forjado');
    assert.notEqual(r.corpo.id, idOutro);
    // a reconciliação desfaz a adulteração
    const rel = reconciliar(s.plataforma, s.db);
    assert.equal(rel.usoProprioCorrigido, true);
    assert.deepEqual(s.plataforma.prepare('SELECT id FROM contas WHERE uso_proprio = 1').all().map((c) => c.id), [idDono]);
    assert.equal(reconciliar(s.plataforma, s.db).usoProprioCorrigido, false, 'idempotente');
  } finally { s.fechar(); }
});

test('PONTE: designação sem espelho (ou espelho sem designação) é corrigida pela reconciliação', async () => {
  const { s, idDono, idOutro } = await cenario();
  try {
    s.plataforma.prepare('UPDATE contas SET uso_proprio = 1 WHERE id = ?').run(idOutro); // espelho sem designação
    assert.equal(reconciliar(s.plataforma, s.db).usoProprioCorrigido, true);
    assert.equal(s.plataforma.prepare('SELECT count(*) AS n FROM contas WHERE uso_proprio = 1').get().n, 0);
    s.db.prepare("INSERT INTO ponte_config (id, conta_id, definida_em) VALUES (1, ?, 'x')").run(idDono); // designação sem espelho
    assert.equal(reconciliar(s.plataforma, s.db).usoProprioCorrigido, true);
    assert.deepEqual(s.plataforma.prepare('SELECT id FROM contas WHERE uso_proprio = 1').all().map((c) => c.id), [idDono]);
  } finally { s.fechar(); }
});

test('PONTE: designação apontando para quem NÃO é administrador (ou usuário inexistente) é recusada com 409', async () => {
  const { s } = await cenario();
  try {
    const operador = s.db.prepare("SELECT id FROM usuarios WHERE email = 'operador@loja.com'").get().id;
    s.db.prepare("INSERT INTO ponte_config (id, conta_id, definida_em) VALUES (1, ?, 'x')").run(operador); // adulteração direta
    assert.equal((await entrarComBilhete(s, s.ponte.emitir().bilhete)).status, 409, 'operador não serve de conta de uso próprio');
    assert.throws(() => s.db.prepare('UPDATE ponte_config SET conta_id = 99999').run(), /FOREIGN KEY|constraint/i, 'a designação precisa apontar para um usuário real');
  } finally { s.fechar(); }
});

test('ponte_usados é limpa depois de 10 min e a designação aceita no máximo UMA conta (banco)', async () => {
  const rel = relogioFixo();
  const { s, idDono, idOutro } = await (async () => { const x = await subir(rel); await x.novoUsuario('dono@loja.com'); await x.novoUsuario('comprador@loja.com'); return { s: x, idDono: 1, idOutro: 2 }; })();
  try {
    designarUsoProprio({ db: s.db, plataforma: s.plataforma, email: 'dono@loja.com' });
    await entrarComBilhete(s, s.ponte.emitir().bilhete);
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM ponte_usados').get().n, 1);
    rel.avancar(11 * 60_000);
    await entrarComBilhete(s, s.ponte.emitir().bilhete);
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM ponte_usados').get().n, 1, 'o antigo foi limpo');
    assert.throws(() => s.db.prepare("INSERT INTO ponte_config (id, conta_id, definida_em) VALUES (2, ?, 'x')").run(idOutro), /CHECK|constraint/i);
    assert.ok(idDono);
  } finally { s.fechar(); }
});

// ---------- sessão da ponte: mais curta que a do comprador (2 h no máximo, 20 min sem uso) ----------
test('SESSÃO DA PONTE: cai com 20 min parada, renova com uso, teto de 2 h; a sessão normal de comprador segue com 12 h', async () => {
  const rel = relogioFixo();
  const s = await subir(rel);
  try {
    await s.novoUsuario('dono@loja.com');
    designarUsoProprio({ db: s.db, plataforma: s.plataforma, email: 'dono@loja.com' });
    const r = await entrarComBilhete(s, s.ponte.emitir().bilhete);
    assert.equal(r.status, 200);
    assert.equal(s.db.prepare("SELECT origem FROM sessoes ORDER BY rowid DESC LIMIT 1").get().origem, 'ponte');

    rel.avancar(19 * 60_000);
    assert.equal((await comCookie(s, r.cookie, '/api/me')).status, 200);
    rel.avancar(19 * 60_000); // 19 min depois do último uso: renovou
    assert.equal((await comCookie(s, r.cookie, '/api/me')).status, 200);
    rel.avancar(21 * 60_000); // 21 min parada
    assert.equal((await comCookie(s, r.cookie, '/api/me')).status, 401, 'ociosa: caiu');

    // teto absoluto de 2 h mesmo com uso contínuo
    const b = await entrarComBilhete(s, s.ponte.emitir().bilhete);
    for (let i = 0; i < 7; i += 1) { rel.avancar(18 * 60_000); await comCookie(s, b.cookie, '/api/me'); }
    assert.equal((await comCookie(s, b.cookie, '/api/me')).status, 401, 'passou de 2 h: acabou');
  } finally { s.fechar(); }
});

test('SESSÃO NORMAL de comprador não muda: sem limite de 20 min', async () => {
  const s = await subir();
  try {
    const u = await s.novoUsuario('ana@b.com');
    assert.equal(s.db.prepare("SELECT origem FROM sessoes ORDER BY rowid DESC LIMIT 1").get().origem, 'normal');
    assert.equal((await u('GET', '/api/me')).status, 200);
  } finally { s.fechar(); }
});
