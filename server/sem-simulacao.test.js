import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco } from './db.js';
import { subir } from './test-utils.js';
import { bancoFalsoPermitido, simulacaoPagamentoPermitida } from './config-processo.js';
import { dadosDaMensagem } from './services/mensagens.js';

// O4: o PRODUTO não tem simulação. O provedor de simulação do WhatsApp e o banco falso existem só para os testes automatizados
// (ligados explicitamente). Uma conta nova começa com o WhatsApp "não configurado" — nunca "simulação".
const AGORA = new Date('2026-12-07T15:00:00Z');

test('app real (sem a opção de testes): WhatsApp começa NÃO CONFIGURADO, sem simulação disponível nem caixa de simulação', async () => {
  const db = abrirBanco(':memory:');
  const s = await subir(() => AGORA, { db, simulacaoWhatsapp: false });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const e = (await admin('GET', '/api/whatsapp')).corpo;
    assert.deepEqual([e.provedor.id, e.provedor.naoConfigurado, e.provedor.simulavel, e.estado, e.ligado], ['NENHUM', true, false, 'DESCONECTADO', false]);
    assert.match(e.provedor.rotulo, /não configurado/i);
    assert.ok(!e.provedoresDisponiveis.includes('MOCK'), JSON.stringify(e.provedoresDisponiveis));
    // nada de QR inventado, leitura simulada, resposta simulada nem caixa de simulação
    const qr = await admin('POST', '/api/whatsapp/parear', {});
    assert.equal(qr.status, 409);
    assert.match(qr.corpo.erro, /configur/i);
    assert.equal((await admin('POST', '/api/whatsapp/parear/simular-leitura', { qr: 'x' })).status, 404);
    assert.equal((await admin('POST', '/api/whatsapp/simular-resposta', { de: '+5511912345678', texto: 'PARAR' })).status, 409);
    assert.equal((await admin('GET', '/api/whatsapp/simulacao')).status, 404);
    assert.equal((await admin('DELETE', '/api/whatsapp/simulacao')).status, 404);
    assert.equal((await admin('PUT', '/api/whatsapp/provedor', { provedor: 'MOCK' })).status, 400, 'não dá para escolher a simulação');
    // e nada é "enviado": o envio de teste diz que não está configurado
    const t = await admin('POST', '/api/whatsapp/teste', {});
    assert.equal(t.status, 409);
    assert.match(t.corpo.erro, /não está configurado/i);
  } finally { s.fechar(); }
});

test('conta que estava "conectada" na antiga simulação: aparece DESCONECTADA e DESLIGADA, sem número (nunca um status falso)', async () => {
  const db = abrirBanco(':memory:');
  const s = await subir(() => AGORA, { db, simulacaoWhatsapp: false });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const dono = db.prepare("SELECT id FROM usuarios WHERE email = 'ana@b.com'").get().id;
    await admin('GET', '/api/whatsapp');
    db.prepare("UPDATE whatsapp_conexoes SET provedor = 'MOCK', estado = 'CONECTADO', numero = '+5511912345678', ligado = 1 WHERE owner_id = ?").run(dono);
    const e = (await admin('GET', '/api/whatsapp')).corpo;
    assert.deepEqual([e.provedor.naoConfigurado, e.estado, e.ligado, e.numero], [true, 'DESCONECTADO', false, null]);
    assert.equal((await admin('POST', '/api/whatsapp/teste', {})).status, 409, 'e nada sai');
  } finally { s.fechar(); }
});

test('migração 032: conexões da antiga simulação são desconectadas e desligadas; as reais ficam como estão', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { DatabaseSync } = await import('node:sqlite');
  const { migrar } = await import('./db.js');
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-032-'));
  const reais = path.join(import.meta.dirname, 'migrations', 'privado');
  for (const f of fs.readdirSync(reais).filter((n) => n.endsWith('.sql') && n < '032')) fs.copyFileSync(path.join(reais, f), path.join(pasta, f));
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrar(db, pasta);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('A', 'a@b.com', 'h'), ('B', 'b@b.com', 'h')").run();
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, estado, numero, ligado) VALUES (1, 'MOCK', 'CONECTADO', '+5511912345678', 1), (2, 'EVOLUTION', 'CONECTADO', '+5511988887777', 1)").run();
  assert.ok(migrar(db).includes('032_fim_simulacao.sql'));
  const l = db.prepare('SELECT owner_id, provedor, estado, numero, ligado FROM whatsapp_conexoes ORDER BY owner_id').all().map((x) => ({ ...x }));
  assert.deepEqual(l, [
    { owner_id: 1, provedor: 'MOCK', estado: 'DESCONECTADO', numero: null, ligado: 0 },
    { owner_id: 2, provedor: 'EVOLUTION', estado: 'CONECTADO', numero: '+5511988887777', ligado: 1 },
  ]);
});

test('banco falso e "simular pagamento": só com variável EXPLÍCITA e nunca em produção', () => {
  assert.equal(bancoFalsoPermitido({}), false, 'em desenvolvimento, sem pedir, NÃO há banco falso');
  assert.equal(bancoFalsoPermitido({ BANCO_FAKE: 'true' }), true);
  assert.equal(bancoFalsoPermitido({ BANCO_FAKE: 'true', NODE_ENV: 'production' }), false);
  assert.equal(simulacaoPagamentoPermitida({}), false);
  assert.equal(simulacaoPagamentoPermitida({ BANCO_SIMULADO: 'true' }), true);
  assert.equal(simulacaoPagamentoPermitida({ BANCO_SIMULADO: 'true', NODE_ENV: 'production' }), false);
});

test('app real: sem banco configurado, comprar/renovar responde que o pagamento não está configurado (nada de Pix falso)', async () => {
  const db = abrirBanco(':memory:');
  const s = await subir(() => AGORA, { db, simulacaoWhatsapp: false, banco: null });
  try {
    const admin = await s.novoUsuario('ana@b.com');
    const r = await admin('POST', '/api/assinatura/renovar', {});
    assert.ok([503, 400, 404, 409].includes(r.status), `${r.status} ${JSON.stringify(r.corpo)}`);
    assert.ok(!JSON.stringify(r.corpo ?? {}).includes('FAKE-PIX'));
  } finally { s.fechar(); }
});

test('mensagem real nunca usa o serviço de exemplo ("Yoga") quando o cliente não tem serviço', () => {
  const d = dadosDaMensagem({ c: { nome: 'Cláudia' }, p: null, servico: null, cfg: { nome_empresa: 'Academia Alfa', chave_pix: null } });
  assert.equal(d.servico, '');
  assert.notEqual(d.plano, 'Yoga');
});
