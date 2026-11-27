import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrar } from './db.js';
import { TIPOS } from './lib/cofre.js';

// W1: modelo de dados para os dois métodos de WhatsApp (QR/Evolution e API oficial da Meta). Só ACRESCENTA: nada existente se perde.
function bancoAntigo() {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-wa-'));
  const reais = path.join(import.meta.dirname, 'migrations', 'privado');
  for (const f of fs.readdirSync(reais).filter((n) => n.endsWith('.sql') && n < '029')) fs.copyFileSync(path.join(reais, f), path.join(pasta, f));
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  migrar(db, pasta);
  db.prepare("INSERT INTO usuarios (nome, email, senha_hash) VALUES ('Ana', 'a@b.com', 'h'), ('Beto', 'b@b.com', 'h')").run();
  return db;
}

test('migração 029: conexões e credenciais antigas são preservadas coluna a coluna', () => {
  const db = bancoAntigo();
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, estado, numero, ligado, ciencia_versao, ciencia_hash, ciencia_usuario_id, ciencia_em, evolution_url, evolution_instancia, webhook_hash) VALUES (1, 'EVOLUTION', 'CONECTADO', '+5511912345678', 1, 1, ?, 1, '2026-11-01T10:00:00Z', 'https://evo.exemplo.com', 'minha-inst', ?)").run('a'.repeat(64), 'b'.repeat(64));
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id) VALUES (2)").run();
  db.prepare("INSERT INTO cofre_credenciais (owner_id, tipo, segredo_cifrado, configurado_em) VALUES (1, 'evolution_chave', 'cifrado-1', '2026-11-01T10:00:00Z')").run();
  db.prepare("INSERT INTO cofre_credenciais (owner_id, tipo, segredo_cifrado, configurado_em) VALUES (1, 'pagamento_token', 'cifrado-2', '2026-11-02T10:00:00Z')").run();
  db.prepare("INSERT INTO cofre_credenciais (owner_id, tipo, segredo_cifrado, configurado_em, revogado_em) VALUES (1, 'evolution_chave', NULL, '2026-10-01T10:00:00Z', '2026-10-15T10:00:00Z')").run();
  const cx = () => db.prepare('SELECT owner_id, provedor, estado, numero, ligado, ciencia_versao, ciencia_hash, ciencia_usuario_id, ciencia_em, evolution_url, evolution_instancia, webhook_hash FROM whatsapp_conexoes ORDER BY owner_id').all().map((x) => ({ ...x }));
  const cf = () => db.prepare('SELECT id, owner_id, tipo, segredo_cifrado, configurado_em, revogado_em FROM cofre_credenciais ORDER BY id').all().map((x) => ({ ...x }));
  const [cxAntes, cfAntes] = [cx(), cf()];
  const novas = migrar(db);
  assert.ok(novas.includes('029_whatsapp_metodos.sql'));
  assert.deepEqual(cx(), cxAntes);
  assert.deepEqual(cf(), cfAntes);
  const meta = db.prepare('SELECT meta_phone_number_id, meta_waba_id, meta_webhook_hash, meta_validada_em FROM whatsapp_conexoes WHERE owner_id = 1').get();
  assert.deepEqual({ ...meta }, { meta_phone_number_id: null, meta_waba_id: null, meta_webhook_hash: null, meta_validada_em: null });
  assert.deepEqual(migrar(db), [], 'idempotente');
});

test('migração 029: o banco aceita o provedor META_CLOUD e os tipos novos do cofre; valores inválidos continuam barrados', () => {
  const db = bancoAntigo();
  migrar(db);
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, meta_phone_number_id, meta_waba_id) VALUES (1, 'META_CLOUD', '109876543210987', '209876543210987')").run();
  assert.throws(() => db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor) VALUES (2, 'OUTRO')").run(), /CHECK|constraint/i);
  assert.throws(() => db.prepare("UPDATE whatsapp_conexoes SET meta_phone_number_id = 'abc' WHERE owner_id = 1").run(), /CHECK|constraint/i, 'só dígitos');
  assert.throws(() => db.prepare("UPDATE whatsapp_conexoes SET meta_waba_id = '1' WHERE owner_id = 1").run(), /CHECK|constraint/i, 'tamanho mínimo');
  for (const tipo of ['meta_token', 'meta_segredo_app']) {
    db.prepare("INSERT INTO cofre_credenciais (owner_id, tipo, segredo_cifrado, configurado_em) VALUES (1, ?, 'x', '2026-11-01T10:00:00Z')").run(tipo);
  }
  assert.throws(() => db.prepare("INSERT INTO cofre_credenciais (owner_id, tipo, segredo_cifrado, configurado_em) VALUES (1, 'inventado', 'x', '2026-11-01T10:00:00Z')").run(), /CHECK|constraint/i);
  assert.ok(TIPOS.includes('meta_token') && TIPOS.includes('meta_segredo_app'));
});

test('migração 029: o hash do webhook da Meta é único; a conexão continua só LIGADA se estiver CONECTADA', () => {
  const db = bancoAntigo();
  migrar(db);
  db.prepare("INSERT INTO whatsapp_conexoes (owner_id, provedor, meta_webhook_hash) VALUES (1, 'META_CLOUD', ?)").run('c'.repeat(64));
  db.prepare('INSERT INTO whatsapp_conexoes (owner_id) VALUES (2)').run();
  assert.throws(() => db.prepare('UPDATE whatsapp_conexoes SET meta_webhook_hash = ? WHERE owner_id = 2').run('c'.repeat(64)), /UNIQUE|constraint/i);
  assert.throws(() => db.prepare("UPDATE whatsapp_conexoes SET meta_webhook_hash = 'curto' WHERE owner_id = 2").run(), /CHECK|constraint/i);
  assert.throws(() => db.prepare('UPDATE whatsapp_conexoes SET ligado = 1 WHERE owner_id = 2').run(), /CHECK|constraint/i);
  // a conta apagada leva a conexão junto (FK mantida)
  db.prepare('DELETE FROM usuarios WHERE id = 1').run();
  assert.equal(db.prepare('SELECT count(*) n FROM whatsapp_conexoes WHERE owner_id = 1').get().n, 0);
});
