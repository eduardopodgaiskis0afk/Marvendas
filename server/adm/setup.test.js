import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { abrirBancos } from '../bancos.js';
import { carregarChaveAdm, criarCriptoAdm, AAD } from './chave-adm.js';
import { criarNucleo, ErroSetup } from './nucleo.js';
import { conferir } from './senha.js';
import { conferirChave } from './chaves-resgate.js';
import { codigoDoPasso, gerarSegredo, passoDe } from './totp.js';

const CHAVE = crypto.randomBytes(32).toString('base64');
const AGORA = new Date('2026-11-20T12:00:10Z');
const SENHA = 'cavalo bateria grampo correto 42';

function ambiente() {
  const { adm } = abrirBancos({ dir: ':memory:', processo: 'adm' });
  const cripto = criarCriptoAdm({ chave: CHAVE });
  const nucleo = criarNucleo({ adm, cripto, custo: 4, relogio: () => AGORA });
  const segredoTotp = gerarSegredo();
  const dados = (extra = {}) => ({
    username: 'felipe.dono', senha: SENHA, email: 'Dono@Exemplo.com', segredoTotp,
    codigoTotp: codigoDoPasso(segredoTotp, passoDe(AGORA)), ...extra,
  });
  return { adm, cripto, nucleo, segredoTotp, dados };
}

test('o adm.db nasce SEM nenhuma conta, nenhuma credencial e nenhuma chave (nada fixo no código)', () => {
  const { adm, nucleo } = ambiente();
  for (const t of ['adm_usuario', 'adm_seguranca', 'adm_chaves_resgate']) {
    assert.equal(adm.prepare(`SELECT count(*) AS n FROM ${t}`).get().n, 0, t);
  }
  assert.equal(nucleo.configurado(), false);
});

test('NENHUM arquivo de código ou migração grava credencial: só o núcleo insere em adm_usuario', () => {
  const raiz = path.resolve(import.meta.dirname, '..');
  const achados = [];
  const visitar = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'dados') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visitar(p);
      else if (/\.(js|sql|json|example)$/.test(e.name) && !e.name.endsWith('.test.js') && e.name !== 'package-lock.json') {
        const texto = fs.readFileSync(p, 'utf8');
        if (/INSERT\s+(OR\s+\w+\s+)?INTO\s+adm_(usuario|seguranca|chaves_resgate)/i.test(texto)) achados.push(path.relative(raiz, p).replace(/\\/g, '/'));
      }
    }
  };
  visitar(raiz);
  assert.deepEqual(achados, ['adm/nucleo.js']);
});

test('instalar: grava tudo certo, devolve 10 chaves e a conta fica travada', async () => {
  const { adm, cripto, nucleo, segredoTotp, dados } = ambiente();
  const { chaves } = await nucleo.instalar(dados());
  assert.equal(chaves.length, 10);
  assert.equal(nucleo.configurado(), true);

  const u = adm.prepare('SELECT * FROM adm_usuario').get();
  assert.equal(u.username, 'felipe.dono');
  assert.ok(await conferir(SENHA, u.senha_hash));
  assert.ok(!u.senha_hash.includes('cavalo'));

  const s = adm.prepare('SELECT * FROM adm_seguranca').get();
  assert.equal(cripto.decifrar(s.email_cifrado, AAD.email), 'dono@exemplo.com', 'e-mail normalizado');
  assert.equal(s.email_hash, cripto.hash('dono@exemplo.com'));
  assert.equal(cripto.decifrar(s.totp_cifrado, AAD.totp), segredoTotp);
  assert.equal(s.totp_ultimo_passo, passoDe(AGORA), 'o código usado no setup já conta como gasto (anti-replay)');

  const linhas = adm.prepare('SELECT * FROM adm_chaves_resgate ORDER BY numero').all();
  assert.equal(linhas.length, 10);
  assert.ok(linhas.every((l) => l.lote === 1 && l.usada_em === null));
  assert.equal(conferirChave(chaves[6].chave, linhas), 7);

  // segunda tentativa: recusada
  await assert.rejects(() => nucleo.instalar(dados({ username: 'outro.dono' })), (e) => e instanceof ErroSetup && /já está configurado/.test(e.message));
  assert.equal(adm.prepare('SELECT count(*) AS n FROM adm_usuario').get().n, 1);
});

test('NADA em texto claro no banco: senha, e-mail, segredo TOTP e chaves de resgate', async () => {
  const { adm, segredoTotp, nucleo, dados } = ambiente();
  const { chaves } = await nucleo.instalar(dados());
  const bytes = JSON.stringify([
    adm.prepare('SELECT * FROM adm_usuario').all(), adm.prepare('SELECT * FROM adm_seguranca').all(), adm.prepare('SELECT * FROM adm_chaves_resgate').all(),
  ]);
  for (const segredo of [SENHA, 'dono@exemplo.com', 'exemplo.com', segredoTotp, ...chaves.flatMap((c) => c.chave.split('-'))]) {
    assert.ok(!bytes.includes(segredo), `vazou em claro: ${segredo.slice(0, 6)}…`);
  }
});

test('instalar valida ANTES de gravar: nada fica pela metade', async () => {
  const { adm, nucleo, dados, segredoTotp } = ambiente();
  const ruins = [
    [{ username: 'ab' }, /Usuário inválido/],
    [{ username: 'com espaço' }, /Usuário inválido/],
    [{ username: 'admin' }, /fácil de adivinhar/],
    [{ username: 'SuperAdmin' }, /fácil de adivinhar/],
    [{ email: 'sem-arroba' }, /E-mail oficial inválido/],
    [{ email: 'a@b' }, /E-mail oficial inválido/],
    [{ email: 'a@b.com\nbcc:x@y.com' }, /E-mail oficial inválido/],
    [{ senha: 'curta' }, /pelo menos 14/],
    [{ senha: 'Password-123456' }, /comum/],
    [{ senha: 'felipe.dono-felipe.dono' }, /usuário ou e-mail/],
    [{ codigoTotp: '000000' }, /Código de 6 dígitos incorreto/],
    [{ codigoTotp: '' }, /Código de 6 dígitos incorreto/],
    [{ codigoTotp: codigoDoPasso(segredoTotp, passoDe(AGORA) + 5) }, /Código de 6 dígitos incorreto/],
  ];
  for (const [extra, regex] of ruins) {
    await assert.rejects(() => nucleo.instalar(dados(extra)), (e) => e instanceof ErroSetup && regex.test(e.message), JSON.stringify(extra));
  }
  for (const t of ['adm_usuario', 'adm_seguranca', 'adm_chaves_resgate']) assert.equal(adm.prepare(`SELECT count(*) AS n FROM ${t}`).get().n, 0, t);
  assert.equal(nucleo.configurado(), false);
});

test('falha no meio da gravação desfaz tudo (transação)', async () => {
  const { adm, cripto, dados } = ambiente();
  adm.exec('CREATE TRIGGER quebra BEFORE INSERT ON adm_chaves_resgate BEGIN SELECT RAISE(ABORT, \'falha simulada\'); END');
  const nucleo = criarNucleo({ adm, cripto, custo: 4, relogio: () => AGORA });
  await assert.rejects(() => nucleo.instalar(dados()), /falha simulada/);
  for (const t of ['adm_usuario', 'adm_seguranca', 'adm_chaves_resgate']) assert.equal(adm.prepare(`SELECT count(*) AS n FROM ${t}`).get().n, 0, t);
});

test('o banco impõe UM Super ADM (id = 1) mesmo se o código for burlado', async () => {
  const { adm, nucleo, dados } = ambiente();
  await nucleo.instalar(dados());
  assert.throws(() => adm.prepare("INSERT INTO adm_usuario (id, username, senha_hash, senha_alterada_em, criado_em) VALUES (2, 'segundo', 'x', 'x', 'x')").run(), /CHECK|constraint/i);
  assert.throws(() => adm.prepare("INSERT INTO adm_usuario (id, username, senha_hash, senha_alterada_em, criado_em) VALUES (1, 'segundo', 'x', 'x', 'x')").run(), /UNIQUE|constraint/i);
});

test('e-mail e TOTP cifrados estão amarrados ao campo (AAD): trocar um pelo outro não decifra', async () => {
  const { adm, cripto, nucleo, dados } = ambiente();
  await nucleo.instalar(dados());
  const s = adm.prepare('SELECT * FROM adm_seguranca').get();
  assert.throws(() => cripto.decifrar(s.totp_cifrado, AAD.email));
  assert.throws(() => cripto.decifrar(s.email_cifrado, AAD.totp));
});

test('CHAVE_ADM: produção exige; dev gera arquivo; ambiente vence', () => {
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, 'tmp-chave-'));
  try {
    const arquivoDev = path.join(dir, '.chave-adm-dev');
    assert.throws(() => carregarChaveAdm({ env: {}, producao: true, arquivoDev }), /CHAVE_ADM é obrigatória/);
    assert.ok(!fs.existsSync(arquivoDev), 'produção nunca gera chave sozinha');
    const dev = carregarChaveAdm({ env: {}, producao: false, arquivoDev });
    assert.ok(fs.existsSync(arquivoDev));
    assert.equal(carregarChaveAdm({ env: {}, producao: false, arquivoDev }).chave, dev.chave, 'estável entre reinícios');
    assert.equal(carregarChaveAdm({ env: { CHAVE_ADM: 'abc', CHAVE_ADM_ANTERIOR: 'old' }, producao: true, arquivoDev }).chave, 'abc');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
