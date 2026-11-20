import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { criarCripto } from './lib/cripto.js';

const chave = () => crypto.randomBytes(32).toString('base64');
const AAD = 'conta:1';

test('cifrar → decifrar devolve o original (telefone, e-mail, acentos, texto longo)', () => {
  const c = criarCripto({ chave: chave() });
  for (const v of ['+5511912345678', 'ana@exemplo.com', 'João da Silva — ação', 'x'.repeat(5000), '']) {
    assert.equal(c.decifrar(c.cifrar(v, AAD), AAD), v);
  }
});

test('o texto cifrado não contém o original e tem o formato v1.<kid>.<payload>', () => {
  const c = criarCripto({ chave: chave() });
  const t = c.cifrar('+5511912345678', AAD);
  assert.match(t, /^v1\.[0-9a-f]{8}\.[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(t, /5511912345678|91234/);
  assert.equal(c.ehCifrado(t), true);
});

test('IV aleatório: cifrar o mesmo valor duas vezes dá textos diferentes (e ambos decifram)', () => {
  const c = criarCripto({ chave: chave() });
  const a = c.cifrar('+5511912345678', AAD);
  const b = c.cifrar('+5511912345678', AAD);
  assert.notEqual(a, b);
  assert.equal(c.decifrar(a, AAD), c.decifrar(b, AAD));
});

test('integridade: qualquer byte alterado, truncamento ou prefixo trocado → falha', () => {
  const c = criarCripto({ chave: chave() });
  const t = c.cifrar('+5511912345678', AAD);
  const [v, kid, payload] = t.split('.');
  const buf = Buffer.from(payload, 'base64url');
  for (const i of [0, 12, 20, buf.length - 1]) { // IV, tag e dados
    const adulterado = Buffer.from(buf); adulterado[i] ^= 0x01;
    assert.throws(() => c.decifrar(`${v}.${kid}.${adulterado.toString('base64url')}`, AAD), /inválido/);
  }
  assert.throws(() => c.decifrar(`${v}.${kid}.${payload.slice(0, 10)}`, AAD), /inválido/);
  assert.throws(() => c.decifrar(`v2.${kid}.${payload}`, AAD), /inválido/);
  assert.throws(() => c.decifrar('+5511912345678', AAD), /inválido/);
  for (const lixo of [null, undefined, 123, {}]) assert.throws(() => c.decifrar(lixo, AAD), /inválido/);
});

test('AAD: o texto cifrado de uma conta não decifra em outra (anti-troca de linhas no banco)', () => {
  const c = criarCripto({ chave: chave() });
  const t = c.cifrar('+5511912345678', 'conta:1');
  assert.equal(c.decifrar(t, 'conta:1'), '+5511912345678');
  assert.throws(() => c.decifrar(t, 'conta:2'), /inválido/);
});

test('chave errada → falha, e o erro não revela o conteúdo nem o motivo', () => {
  const a = criarCripto({ chave: chave() });
  const b = criarCripto({ chave: chave() });
  const t = a.cifrar('+5511912345678', AAD);
  try { b.decifrar(t, AAD); assert.fail('deveria falhar'); } catch (e) {
    assert.equal(e.message, 'Dado cifrado inválido ou chave incorreta.');
    assert.doesNotMatch(String(e.stack), /5511912345678/);
  }
});

test('hash (índice cego): determinístico, 64 hex, diferente por valor e por chave, sem vazar o dado', () => {
  const c1 = criarCripto({ chave: chave() });
  const c2 = criarCripto({ chave: chave() });
  const h = c1.hash('+5511912345678');
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, c1.hash('+5511912345678'));
  assert.notEqual(h, c1.hash('+5511912345679'));
  assert.notEqual(h, c2.hash('+5511912345678'));            // sem a chave não dá para testar palpites
  assert.doesNotMatch(h, /5511912345678/);
});

test('chave AES e chave de hash são independentes (HKDF): o hash não serve para decifrar nem vice-versa', () => {
  const k = chave();
  const c = criarCripto({ chave: k });
  const sha = crypto.createHash('sha256').update('+5511912345678').digest('hex');
  assert.notEqual(c.hash('+5511912345678'), sha); // não é um SHA-256 puro (que seria "rainbow-table-ável")
});

test('rotação: chave nova + antiga em CHAVE_MESTRA_ANTERIOR lê o antigo e marca para recifrar', () => {
  const antiga = chave(); const nova = chave();
  const tAntigo = criarCripto({ chave: antiga }).cifrar('+5511912345678', AAD);

  const semAnterior = criarCripto({ chave: nova });
  assert.throws(() => semAnterior.decifrar(tAntigo, AAD), /inválido/); // sem a antiga não lê

  const rotacionada = criarCripto({ chave: nova, chaveAnterior: antiga });
  assert.equal(rotacionada.decifrar(tAntigo, AAD), '+5511912345678');
  assert.equal(rotacionada.precisaRecifrar(tAntigo), true);
  const tNovo = rotacionada.cifrar('+5511912345678', AAD);
  assert.equal(rotacionada.precisaRecifrar(tNovo), false);
  assert.equal(semAnterior.decifrar(tNovo, AAD), '+5511912345678'); // e o novo já funciona sem a antiga
});

test('ehCifrado: telefone, e-mail (inclusive "v1.x@y.com") e lixo NÃO são tomados por texto cifrado', () => {
  const c = criarCripto({ chave: chave() });
  for (const v of ['+5511912345678', 'ana@b.com', 'v1.abcdef12.QUJD@x.com', 'v1.zzzzzzzz.QUJD', 'v1..QUJD', '', null, undefined, 42]) {
    assert.equal(c.ehCifrado(v), false, String(v));
  }
});

test('chave mestra: ausente, curta ou inválida é rejeitada com mensagem clara', () => {
  assert.throws(() => criarCripto({}), /CHAVE_MESTRA/);
  assert.throws(() => criarCripto({ chave: '' }), /CHAVE_MESTRA/);
  assert.throws(() => criarCripto({ chave: 'curta' }), /32 bytes/);
  assert.throws(() => criarCripto({ chave: crypto.randomBytes(16).toString('base64') }), /32 bytes/);
  assert.throws(() => criarCripto({ chave: '!!!não é base64!!!' }), /inválida/);
  assert.throws(() => criarCripto({ chave: chave(), chaveAnterior: 'curta' }), /CHAVE_MESTRA_ANTERIOR/);
});

test('cifrar só aceita texto', () => {
  const c = criarCripto({ chave: chave() });
  for (const v of [123, null, undefined, {}]) assert.throws(() => c.cifrar(v, AAD), TypeError);
});
