import test from 'node:test';
import assert from 'node:assert/strict';
import { subir } from '../test-utils.js';
import { EMAIL_OFICIAL, SENHA, USUARIO, subirAdm } from './teste-util.js';

// O /api/login dos compradores NUNCA aceita o Super ADM: ele não existe no banco privado (outro arquivo) e a resposta
// é idêntica à de qualquer credencial errada. E o inverso: um comprador nunca entra pelo acesso restrito.
test('o login dos compradores recusa o Super ADM (mesma resposta de credencial errada)', async () => {
  const app = await subir();
  const adm = await subirAdm();
  try {
    await app.novoUsuario('ana@b.com');
    const anon = async (corpo) => {
      const r = await fetch(`${app.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' }, body: JSON.stringify(corpo) });
      return { status: r.status, corpo: await r.json() };
    };
    const errada = await anon({ email: 'ana@b.com', senha: 'senha-errada-qualquer' });
    for (const tentativa of [{ email: EMAIL_OFICIAL, senha: SENHA }, { email: USUARIO, senha: SENHA }, { email: `${USUARIO}@exemplo.com`, senha: SENHA }]) {
      const r = await anon(tentativa);
      assert.deepEqual([r.status, r.corpo], [errada.status, errada.corpo], JSON.stringify(Object.keys(tentativa)));
    }

    // o comprador, com a senha CERTA dele, não passa pelo acesso restrito
    const c = adm.novoCliente();
    const r = await c('POST', '/api/adm/login', { username: 'ana@b.com', senha: '12345678' });
    assert.equal(r.status, 401);
    assert.equal(adm.adm.prepare('SELECT count(*) AS n FROM adm_login_pendente').get().n, 0);
  } finally { app.fechar(); adm.fechar(); }
});
