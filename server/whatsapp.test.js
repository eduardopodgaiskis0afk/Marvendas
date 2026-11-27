import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir } from './test-utils.js';
import { criarMockProvider } from './lib/whatsapp/mock.js';
import { validarProvedor } from './lib/whatsapp/provider.js';
import { avaliarEnvio, lerConexao } from './lib/whatsapp/conexao.js';
import { RISCO_HASH, RISCO_VERSAO } from './lib/whatsapp/risco.js';

// T34: conexão de WhatsApp por empresa. QR só na memória e só da própria empresa; interruptor (desligado/desconectado =
// zero envios, garantido também pelo banco); aviso de risco só quando o PROVEDOR declara risco, com ciência registrada
// (versão + hash + quem + quando); provedor de teste envia para a caixa de simulação, nunca para fora.
const clock = { agora: new Date('2026-12-08T15:00:00Z') };
const relogio = () => clock.agora;

async function cenario({ risco = false } = {}) {
  clock.agora = new Date('2026-12-08T15:00:00Z');
  const db = abrirBanco(':memory:');
  const provedores = { MOCK: criarMockProvider({ db, relogio, riscoBanimento: risco }) };
  const s = await subir(relogio, { db, provedoresWhatsapp: provedores });
  const admin = await s.novoUsuario('ana@b.com');
  const outro = await s.novoUsuario('bia@b.com');
  const dono = (e) => db.prepare('SELECT id FROM usuarios WHERE email = ?').get(e).id;
  return { s, db, provedores, admin, outro, donoA: dono('ana@b.com'), donoB: dono('bia@b.com') };
}
const estado = async (u) => (await u('GET', '/api/whatsapp')).corpo;
async function conectar(u) {
  const { qr } = (await u('POST', '/api/whatsapp/parear')).corpo;
  return u('POST', '/api/whatsapp/parear/simular-leitura', { qr });
}

// ---------- biblioteca ----------
test('provedor: precisa declarar riscoBanimento (booleano) e os métodos do contrato', async () => {
  const { s, db } = await cenario();
  try {
    assert.equal(criarMockProvider({ db }).riscoBanimento, false);
    assert.equal(criarMockProvider({ db, riscoBanimento: true }).riscoBanimento, true);
    assert.throws(() => validarProvedor({ id: 'X', rotulo: 'x', iniciarPareamento() {}, enviarTexto() {} }), /riscoBanimento/);
    assert.throws(() => validarProvedor({ id: 'X', rotulo: 'x', riscoBanimento: 'sim', iniciarPareamento() {}, enviarTexto() {} }), /booleano|verdadeiro/);
    assert.throws(() => validarProvedor({ id: 'X', rotulo: 'x', riscoBanimento: false, iniciarPareamento() {} }), /enviarTexto/);
  } finally { s.fechar(); }
});

test('guarda de envio: desligado, desconectado e sem ciência = zero envios; só passa com tudo certo', async () => {
  const { s, db, provedores, admin, donoA } = await cenario({ risco: true });
  try {
    assert.equal(avaliarEnvio(db, provedores, donoA).motivo, 'DESLIGADO');
    await conectar(admin);
    assert.equal(avaliarEnvio(db, provedores, donoA).motivo, 'DESLIGADO', 'conectado mas desligado');
    // o banco impede ligar sem conexão, mesmo por SQL direto
    await admin('POST', '/api/whatsapp/desconectar', {});
    assert.throws(() => db.prepare('UPDATE whatsapp_conexoes SET ligado = 1 WHERE owner_id = ?').run(donoA), /CHECK|constraint/i);
    await conectar(admin);
    db.prepare('UPDATE whatsapp_conexoes SET ligado = 1 WHERE owner_id = ?').run(donoA); // forçado: ligado e conectado, mas sem ciência
    assert.equal(avaliarEnvio(db, provedores, donoA).motivo, 'SEM_CIENCIA');
    await admin('POST', '/api/whatsapp/ciencia', { versao: RISCO_VERSAO, hash: RISCO_HASH });
    assert.equal(avaliarEnvio(db, provedores, donoA).ok, true);
    assert.equal(avaliarEnvio(db, {}, donoA).motivo, 'PROVEDOR_INDISPONIVEL');
    assert.equal(lerConexao(db, donoA).ligado, 1);
  } finally { s.fechar(); }
});

// ---------- rotas ----------
test('estado inicial (ambiente de TESTES): provedor de simulação, desconectado e desligado, sem aviso de risco', async () => {
  const { s, admin } = await cenario();
  try {
    const e = await estado(admin);
    assert.deepEqual(e.provedor, { id: 'MOCK', rotulo: 'Simulação (nenhuma mensagem real é enviada)', riscoBanimento: false, simulavel: true, naoConfigurado: false });
    assert.deepEqual([e.estado, e.numero, e.ligado, e.risco, e.credencialEvolution], ['DESCONECTADO', null, false, null, false]);
  } finally { s.fechar(); }
});

test('pareamento: QR só da própria empresa, expira, uso único e nunca é gravado nem aparece no estado', async () => {
  const { s, db, admin, outro } = await cenario();
  try {
    const r = await admin('POST', '/api/whatsapp/parear', {});
    assert.equal(r.status, 200);
    assert.equal(r.cabecalhos['cache-control'], 'no-store');
    assert.match(r.corpo.qr, /^SIMULACAO-[0-9a-f]{24}$/);
    assert.equal(new Date(r.corpo.expiraEm).getTime(), clock.agora.getTime() + 60_000);
    // nem no banco nem no estado
    const tudo = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())).join('\n');
    assert.ok(!tudo.includes(r.corpo.qr), 'o QR foi gravado no banco');
    assert.ok(!JSON.stringify(await estado(admin)).includes(r.corpo.qr));
    // outra empresa não consegue usar o QR desta
    assert.equal((await outro('POST', '/api/whatsapp/parear/simular-leitura', { qr: r.corpo.qr })).status, 409, 'a outra empresa nem tem QR pendente');
    await outro('POST', '/api/whatsapp/parear', {});
    assert.equal((await outro('POST', '/api/whatsapp/parear/simular-leitura', { qr: r.corpo.qr })).status, 400, 'QR da outra empresa é inválido');
    assert.equal((await estado(outro)).estado, 'DESCONECTADO');
    // QR errado não conecta; certo conecta, DESLIGADO
    assert.equal((await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr: 'SIMULACAO-errado' })).status, 400);
    assert.equal((await admin('POST', '/api/whatsapp/parear/simular-leitura', {})).status, 400);
    const ok = await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr: r.corpo.qr });
    assert.equal(ok.status, 200);
    assert.deepEqual([ok.corpo.estado, ok.corpo.ligado, ok.corpo.numero], ['CONECTADO', false, '+5500000000000']);
    // uso único
    assert.equal((await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr: r.corpo.qr })).status, 409);
    // já conectado: não gera outro QR
    assert.equal((await admin('POST', '/api/whatsapp/parear', {})).status, 409);
  } finally { s.fechar(); }
});

test('QR expira em 60 segundos', async () => {
  const { s, admin } = await cenario();
  try {
    const { qr } = (await admin('POST', '/api/whatsapp/parear', {})).corpo;
    clock.agora = new Date(clock.agora.getTime() + 61_000);
    const r = await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr });
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /expirou/);
    assert.equal((await estado(admin)).estado, 'DESCONECTADO');
  } finally { s.fechar(); }
});

test('interruptor: só liga conectado; desligar e desconectar sempre valem; desconectar desliga', async () => {
  const { s, admin } = await cenario();
  try {
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).status, 409, 'desconectado');
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: 'sim' })).status, 400);
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', {})).status, 400);
    await conectar(admin);
    const lig = await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    assert.equal(lig.status, 200);
    assert.equal(lig.corpo.ligado, true);
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: false })).corpo.ligado, false);
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    const d = await admin('POST', '/api/whatsapp/desconectar', {});
    assert.deepEqual([d.corpo.estado, d.corpo.ligado, d.corpo.numero], ['DESCONECTADO', false, null]);
  } finally { s.fechar(); }
});

test('aviso de risco: só quando o provedor declara; recusa ligar sem ciência vigente; ciência registra versão, hash, quem e quando', async () => {
  const { s, db, provedores, admin, donoA } = await cenario({ risco: true });
  try {
    await conectar(admin);
    const e = await estado(admin);
    assert.equal(e.provedor.riscoBanimento, true);
    assert.deepEqual([e.risco.versao, e.risco.hash, e.risco.cienciaVigente, e.risco.cienciaEm], [RISCO_VERSAO, RISCO_HASH, false, null]);
    assert.match(e.risco.texto, /alternativo de integração por QR Code/);
    const bloqueado = await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    assert.equal(bloqueado.status, 409);
    assert.equal(bloqueado.corpo.codigo, 'SEM_CIENCIA');
    // ciência com texto/versão desatualizados é recusada
    assert.equal((await admin('POST', '/api/whatsapp/ciencia', { versao: RISCO_VERSAO, hash: 'a'.repeat(64) })).status, 400);
    assert.equal((await admin('POST', '/api/whatsapp/ciencia', { versao: RISCO_VERSAO + 1, hash: RISCO_HASH })).status, 400);
    assert.equal((await admin('POST', '/api/whatsapp/ciencia', {})).status, 400);
    const ok = await admin('POST', '/api/whatsapp/ciencia', { versao: RISCO_VERSAO, hash: RISCO_HASH });
    assert.equal(ok.status, 200);
    assert.equal(ok.corpo.risco.cienciaVigente, true);
    assert.equal(ok.corpo.risco.cienciaEm, clock.agora.toISOString());
    const linha = db.prepare('SELECT ciencia_versao, ciencia_hash, ciencia_usuario_id, ciencia_em FROM whatsapp_conexoes WHERE owner_id = ?').get(donoA);
    assert.deepEqual({ ...linha }, { ciencia_versao: RISCO_VERSAO, ciencia_hash: RISCO_HASH, ciencia_usuario_id: db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id, ciencia_em: clock.agora.toISOString() });
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).status, 200);
    // se a ciência de uma versão antiga for a que está gravada, ela não vale mais (e o envio é recusado de novo)
    db.prepare('UPDATE whatsapp_conexoes SET ciencia_versao = 0 WHERE owner_id = ?').run(donoA);
    assert.equal((await estado(admin)).risco.cienciaVigente, false);
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: false });
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).status, 409);
    // ciência de um TEXTO antigo (mesma versão, hash diferente) também não vale
    db.prepare('UPDATE whatsapp_conexoes SET ciencia_versao = ?, ciencia_hash = ? WHERE owner_id = ?').run(RISCO_VERSAO, 'b'.repeat(64), donoA);
    assert.equal((await estado(admin)).risco.cienciaVigente, false);
    assert.equal(avaliarEnvio(db, provedores, donoA).ok, false);
    // o banco exige ciência completa ou nenhuma
    assert.throws(() => db.prepare('UPDATE whatsapp_conexoes SET ciencia_em = NULL WHERE owner_id = ?').run(donoA), /CHECK|constraint/i);
  } finally { s.fechar(); }
});

test('sem risco declarado: não há aviso e a ciência não é aceita nem exigida', async () => {
  const { s, admin } = await cenario();
  try {
    await conectar(admin);
    assert.equal((await admin('POST', '/api/whatsapp/ciencia', { versao: RISCO_VERSAO, hash: RISCO_HASH })).status, 409);
    assert.equal((await admin('PUT', '/api/whatsapp/interruptor', { ligado: true })).status, 200);
  } finally { s.fechar(); }
});

test('teste e caixa de simulação: só para o WhatsApp da empresa, só com tudo ligado; nada sai de verdade; isolado por empresa', async () => {
  const { s, admin, outro } = await cenario();
  try {
    assert.equal((await admin('POST', '/api/whatsapp/teste', {})).corpo.codigo, 'DESLIGADO');
    await conectar(admin);
    assert.equal((await admin('POST', '/api/whatsapp/teste', {})).corpo.codigo, 'DESLIGADO', 'conectado mas desligado = zero envios');
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: true });
    const semNumero = await admin('POST', '/api/whatsapp/teste', {});
    assert.equal(semNumero.status, 409);
    assert.match(semNumero.corpo.erro, /Configurações/);
    await admin('PUT', '/api/config', { nomeEmpresa: 'Academia Alfa', whatsapp: '(11) 91234-5678' });
    // número informado na requisição é IGNORADO: o destino é sempre o da empresa
    const t = await admin('POST', '/api/whatsapp/teste', { para: '+5511999999999', texto: 'invasor' });
    assert.equal(t.status, 200);
    const caixa = (await admin('GET', '/api/whatsapp/simulacao')).corpo.itens;
    assert.equal(caixa.length, 1);
    assert.deepEqual([caixa[0].tipo, caixa[0].para, caixa[0].comImagem], ['TESTE', '+5511912345678', false]);
    assert.match(caixa[0].texto, /^Teste de conexão enviado por Academia Alfa\./);
    assert.ok(!caixa[0].texto.includes('invasor'));
    // desligar corta o envio na hora
    await admin('PUT', '/api/whatsapp/interruptor', { ligado: false });
    assert.equal((await admin('POST', '/api/whatsapp/teste', {})).status, 409);
    assert.equal((await admin('GET', '/api/whatsapp/simulacao')).corpo.itens.length, 1, 'nada novo na caixa');
    // outra empresa: caixa vazia e sem acesso à da primeira
    assert.deepEqual((await outro('GET', '/api/whatsapp/simulacao')).corpo.itens, []);
    assert.equal((await outro('DELETE', '/api/whatsapp/simulacao')).corpo.removidas, 0);
    assert.equal((await admin('GET', '/api/whatsapp/simulacao')).corpo.itens.length, 1);
    assert.equal((await admin('GET', '/api/whatsapp/simulacao?limite=0')).status, 400);
    assert.equal((await admin('GET', '/api/whatsapp/simulacao?limite=101')).status, 400);
    assert.equal((await admin('DELETE', '/api/whatsapp/simulacao')).corpo.removidas, 1);
    assert.deepEqual((await admin('GET', '/api/whatsapp/simulacao')).corpo.itens, []);
  } finally { s.fechar(); }
});

test('a caixa guarda só as últimas 200 mensagens por empresa', async () => {
  const { s, db, provedores, donoA, donoB } = await cenario();
  try {
    for (let i = 0; i < 205; i += 1) provedores.MOCK.enviarTexto({ dono: donoA, tipo: 'TESTE', para: '+5511900000000', texto: `m${i}` });
    provedores.MOCK.enviarTexto({ dono: donoB, tipo: 'TESTE', para: '+5511900000000', texto: 'da outra' });
    const n = (d) => db.prepare('SELECT COUNT(*) n FROM whatsapp_simulacao WHERE owner_id = ?').get(d).n;
    assert.deepEqual([n(donoA), n(donoB)], [200, 1]);
    assert.equal(db.prepare('SELECT texto FROM whatsapp_simulacao WHERE owner_id = ? ORDER BY id LIMIT 1').get(donoA).texto, 'm5', 'sobram as mais novas');
  } finally { s.fechar(); }
});

test('permissão: operador 403 em tudo; sem login 401', async () => {
  const { s, admin } = await cenario();
  try {
    await admin('POST', '/api/equipe', { nome: 'Operador Um', email: 'op@b.com', senha: 'senha-operador-1' });
    const op = await s.entrar('op@b.com', 'senha-operador-1');
    for (const [m, c, corpo] of [['GET', '/api/whatsapp'], ['POST', '/api/whatsapp/parear', {}], ['PUT', '/api/whatsapp/interruptor', { ligado: true }], ['POST', '/api/whatsapp/ciencia', {}], ['POST', '/api/whatsapp/teste', {}], ['GET', '/api/whatsapp/simulacao'], ['DELETE', '/api/whatsapp/simulacao']]) {
      assert.equal((await op(m, c, corpo)).status, 403, `${m} ${c}`);
    }
    const sem = await s.entrar('x@y.com', 'nada-nada-1');
    assert.equal((await sem('GET', '/api/whatsapp')).status, 401);
  } finally { s.fechar(); }
});
