import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir, CHAVE_COFRE_TESTE } from './test-utils.js';
import { criarCripto, chavesDoAmbiente } from './lib/cripto.js';
import { criarCofre } from './lib/cofre.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { criarMetaProvider } from './lib/whatsapp/meta.js';

// W2: a API oficial só vira o método ativo da empresa depois de número + token + VALIDAÇÃO real (nunca por simples escolha).
async function cenario() {
  const db = abrirBanco(':memory:');
  const cripto = criarCripto(chavesDoAmbiente());
  const cofre = criarCofre({ db, cripto: criarCripto({ chave: CHAVE_COFRE_TESTE }) });
  const provedores = { MOCK: criarMockProvider({ db, relogio: () => new Date() }), META_CLOUD: criarMetaProvider({ db, cofre }) };
  const s = await subir(() => new Date('2026-12-07T15:00:00Z'), { db, cripto, cofre, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
  return { db, cofre, s, admin, dono };
}
const trocar = (c) => c.admin('PUT', '/api/whatsapp/provedor', { provedor: 'META_CLOUD' });

test('trocar para a API oficial: exige número, token e validação real; sem isso o método não muda', async () => {
  const c = await cenario();
  try {
    assert.ok((await c.admin('GET', '/api/whatsapp')).corpo.provedoresDisponiveis.includes('META_CLOUD'));
    // sem nada
    let r = await trocar(c);
    assert.equal(r.status, 409);
    // com número, sem token
    c.db.prepare("INSERT OR IGNORE INTO whatsapp_conexoes (owner_id) VALUES (?)").run(c.dono);
    c.db.prepare("UPDATE whatsapp_conexoes SET meta_phone_number_id = '109876543210987' WHERE owner_id = ?").run(c.dono);
    assert.equal((await trocar(c)).status, 409);
    // com token, mas nunca validado
    c.cofre.definir(c.dono, 'meta_token', 'EAAG-token-de-teste-0123456789', c.dono);
    r = await trocar(c);
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /Valide a conexão/);
    assert.equal(c.db.prepare('SELECT provedor FROM whatsapp_conexoes WHERE owner_id = ?').get(c.dono).provedor, 'MOCK');
    // validada de verdade → troca
    c.db.prepare("UPDATE whatsapp_conexoes SET meta_validada_em = '2026-12-07T15:00:00Z' WHERE owner_id = ?").run(c.dono);
    r = await trocar(c);
    assert.equal(r.status, 200);
    assert.deepEqual([r.corpo.provedor.id, r.corpo.provedor.riscoBanimento, r.corpo.risco], ['META_CLOUD', false, null]);
    assert.ok(!JSON.stringify(r.corpo).includes('EAAG'), 'token na resposta');
  } finally { c.s.fechar(); }
});
