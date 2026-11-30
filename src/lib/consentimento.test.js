import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAVE, VERSAO, aceitarTudo, executarSeConsentido, lerConsentimento, permitido, recusarOpcionais, registrarConsentimento, revogarConsentimento } from './consentimento.js';

const novoArmazenamento = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; };

test('sem resposta: nada opcional é permitido; necessários sempre', () => {
  const a = novoArmazenamento();
  assert.equal(lerConsentimento(a), null);
  assert.equal(permitido('necessarios', a), true);
  assert.equal(permitido('analiticos', a), false);
  assert.equal(permitido('marketing', a), false);
  assert.equal(permitido('qualquer-outra', a), false);
});

test('recusar: grava a recusa (com data e versão) e continua sem permitir rastreamento', () => {
  const a = novoArmazenamento();
  const r = recusarOpcionais({ armazenamento: a, agora: () => new Date('2026-12-01T12:00:00Z') });
  assert.deepEqual(r.categorias, { necessarios: true, analiticos: false, marketing: false });
  assert.equal(r.em, '2026-12-01T12:00:00.000Z');
  assert.equal(r.versao, VERSAO);
  assert.equal(permitido('analiticos', a), false);
  assert.equal(lerConsentimento(a).categorias.marketing, false);
});

test('aceitar libera as categorias opcionais; revogar volta a perguntar e bloqueia de novo', () => {
  const a = novoArmazenamento();
  aceitarTudo({ armazenamento: a });
  assert.equal(permitido('analiticos', a), true);
  assert.equal(permitido('marketing', a), true);
  revogarConsentimento(a);
  assert.equal(lerConsentimento(a), null);
  assert.equal(permitido('analiticos', a), false);
});

test('escolha parcial: só o que veio exatamente true; lixo no armazenamento vira recusa', () => {
  const a = novoArmazenamento();
  registrarConsentimento({ analiticos: true, marketing: 'sim' }, { armazenamento: a });
  assert.equal(permitido('analiticos', a), true);
  assert.equal(permitido('marketing', a), false, '"sim" não é true');
  a.setItem(CHAVE, '{"versao":1,"em":"x","categorias":{"analiticos":"true","marketing":1}}');
  assert.equal(permitido('analiticos', a), false);
  assert.equal(permitido('marketing', a), false);
  for (const lixo of ['', 'não-json', 'null', '[]', '{"versao":99,"em":"x","categorias":{"analiticos":true}}', '{"versao":1,"categorias":{"analiticos":true}}']) {
    a.setItem(CHAVE, lixo);
    assert.equal(lerConsentimento(a), null, lixo);
    assert.equal(permitido('analiticos', a), false, lixo);
  }
});

test('armazenamento indisponível: não quebra e nada opcional é permitido', () => {
  const quebrado = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); }, removeItem() { throw new Error('bloqueado'); } };
  assert.equal(lerConsentimento(quebrado), null);
  assert.equal(permitido('analiticos', quebrado), false);
  assert.doesNotThrow(() => recusarOpcionais({ armazenamento: quebrado }));
  assert.doesNotThrow(() => revogarConsentimento(quebrado));
});

test('executarSeConsentido: não inicia antes do aceite, inicia ao aceitar, para ao revogar e nunca duas vezes', () => {
  const a = novoArmazenamento();
  const eventos = [];
  const cancelar = executarSeConsentido('analiticos', () => eventos.push('inicio'), { parar: () => eventos.push('parou'), armazenamento: a });
  assert.deepEqual(eventos, [], 'sem resposta: nada carrega');
  recusarOpcionais({ armazenamento: a });
  assert.deepEqual(eventos, [], 'recusou: nada carrega');
  aceitarTudo({ armazenamento: a });
  aceitarTudo({ armazenamento: a });
  assert.deepEqual(eventos, ['inicio'], 'aceitar de novo não reinicia');
  revogarConsentimento(a);
  assert.deepEqual(eventos, ['inicio', 'parou']);
  cancelar();
  aceitarTudo({ armazenamento: a });
  assert.deepEqual(eventos, ['inicio', 'parou'], 'cancelado: não reage mais');
});

test('executarSeConsentido: já consentido ao abrir inicia na hora; categoria inexistente nunca inicia', () => {
  const a = novoArmazenamento();
  aceitarTudo({ armazenamento: a });
  let n = 0;
  const c1 = executarSeConsentido('marketing', () => { n += 1; }, { armazenamento: a });
  assert.equal(n, 1);
  const c2 = executarSeConsentido('inventada', () => { n += 100; }, { armazenamento: a });
  assert.equal(n, 1);
  c1(); c2();
});
