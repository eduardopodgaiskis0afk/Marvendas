import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { abrirBanco } from './db.js';
import { abrirBancos, adotarBancoLegado, BANCOS_POR_PROCESSO, MIGRACOES } from './bancos.js';

const tabelasDe = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bancos-'));

// Tabelas que são PRIVADAS do comprador: a conexão do Super ADM não pode enxergar nenhuma.
const privadas = () => tabelasDe(abrirBanco(':memory:', MIGRACOES.privado)).filter((t) => t !== 'schema_migrations');

test('cada processo recebe SÓ os bancos permitidos (e o objeto é imutável)', () => {
  assert.deepEqual(Object.keys(abrirBancos({ dir: ':memory:', processo: 'adm' })).sort(), ['adm', 'plataforma']);
  assert.deepEqual(Object.keys(abrirBancos({ dir: ':memory:', processo: 'app' })).sort(), ['plataforma', 'privado']);
  assert.deepEqual(Object.keys(abrirBancos({ dir: ':memory:', processo: 'worker' })).sort(), ['plataforma', 'privado']);
  assert.ok(!('privado' in abrirBancos({ dir: ':memory:', processo: 'adm' })));
  assert.ok(!('adm' in abrirBancos({ dir: ':memory:', processo: 'app' })));
  const b = abrirBancos({ dir: ':memory:', processo: 'adm' });
  assert.throws(() => { 'use strict'; b.privado = {}; }, TypeError); // não dá para "acrescentar" o privado depois
  assert.throws(() => abrirBancos({ dir: ':memory:', processo: 'qualquer' }), /desconhecido/);
  assert.deepEqual(BANCOS_POR_PROCESSO.adm, ['adm', 'plataforma']);
});

test('BARREIRA: na conexão do Super ADM, TODA tabela privada responde "no such table"', () => {
  const lista = privadas();
  assert.ok(lista.length >= 7, `esperava as tabelas privadas, achei ${lista.length}`);
  for (const t of ['clientes', 'produtos', 'cobrancas', 'usuarios', 'sessoes', 'senha_resets']) assert.ok(lista.includes(t), t);

  const { adm, plataforma } = abrirBancos({ dir: ':memory:', processo: 'adm' });
  for (const [nome, db] of [['adm', adm], ['plataforma', plataforma]]) {
    const visiveis = new Set(tabelasDe(db));
    for (const t of lista) {
      assert.ok(!visiveis.has(t), `${nome}: a tabela privada ${t} existe!`);
      assert.throws(() => db.prepare(`SELECT * FROM ${t}`), /no such table/i, `${nome}.${t}`);
      assert.throws(() => db.exec(`DELETE FROM ${t}`), /no such table/i, `${nome}.${t}`);
    }
  }
});

test('BARREIRA em disco: o processo do Super ADM nem cria nem abre o privado.db (e o app não toca o adm.db)', () => {
  const dir = tmp();
  abrirBancos({ dir, processo: 'adm' });
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort(), ['adm.db', 'plataforma.db']);

  const dir2 = tmp();
  abrirBancos({ dir: dir2, processo: 'app' });
  assert.deepEqual(fs.readdirSync(dir2).filter((f) => f.endsWith('.db')).sort(), ['plataforma.db', 'privado.db']);
  abrirBancos({ dir: dir2, processo: 'worker' });
  assert.ok(!fs.existsSync(path.join(dir2, 'adm.db')));
});

test('defesa em profundidade: a conexão recusa ATTACH/DETACH/extensões/VACUUM INTO (não dá para abrir o privado.db por SQL)', () => {
  const dir = tmp();
  abrirBancos({ dir, processo: 'app' }); // cria privado.db no disco
  const { adm } = abrirBancos({ dir, processo: 'adm' });
  const alvo = path.join(dir, 'privado.db').replace(/\\/g, '/');
  for (const sql of [`ATTACH DATABASE '${alvo}' AS roubo`, `attach '${alvo}' as r`, 'DETACH DATABASE roubo', "SELECT load_extension('x')", "VACUUM INTO 'copia.db'", 'ATTACH DATABASE ? AS x']) {
    assert.throws(() => adm.exec(sql), /não permitido/, sql);
    assert.throws(() => adm.prepare(sql), /não permitido/, sql);
  }
  assert.deepEqual(tabelasDe(adm).filter((t) => t === 'clientes'), []);
  adm.prepare('SELECT * FROM schema_migrations').all(); // consultas normais seguem funcionando
  adm.exec('CREATE TABLE IF NOT EXISTS attachments_teste (x INTEGER)'); // "attachments" não é o comando ATTACH
});

test('cada banco é migrado com as SUAS migrações (adm 4, plataforma 14, privado 36)', () => {
  const n = (db) => db.prepare('SELECT count(*) AS n FROM schema_migrations').get().n;
  const adm = abrirBancos({ dir: ':memory:', processo: 'adm' });
  const app = abrirBancos({ dir: ':memory:', processo: 'app' });
  assert.deepEqual([n(adm.adm), n(adm.plataforma), n(app.privado)], [4, 14, 36]);
});

test('adotarBancoLegado: o recarga.db vira privado.db (com -wal/-shm), sem copiar nem apagar dados', () => {
  const dir = tmp();
  const legado = path.join(dir, 'recarga.db');
  const db = new DatabaseSync(legado);
  db.exec('CREATE TABLE marca (x TEXT); INSERT INTO marca VALUES (\'ola\')');
  db.close();
  fs.writeFileSync(`${legado}-wal`, 'wal');
  fs.writeFileSync(`${legado}-shm`, 'shm');

  const destino = path.join(dir, 'dados');
  assert.equal(adotarBancoLegado({ dir: destino, legado }), true);
  assert.ok(!fs.existsSync(legado) && !fs.existsSync(`${legado}-wal`));
  assert.ok(fs.existsSync(path.join(destino, 'privado.db-wal')) && fs.existsSync(path.join(destino, 'privado.db-shm')));
  const lido = new DatabaseSync(path.join(destino, 'privado.db'));
  assert.equal(lido.prepare('SELECT x FROM marca').get().x, 'ola');
  lido.close();
});

test('adotarBancoLegado: nunca sobrescreve um privado.db existente e ignora quem não tem legado', () => {
  const dir = tmp();
  const legado = path.join(dir, 'recarga.db');
  fs.writeFileSync(legado, 'legado');
  fs.mkdirSync(path.join(dir, 'dados'));
  fs.writeFileSync(path.join(dir, 'dados', 'privado.db'), 'novo');
  assert.equal(adotarBancoLegado({ dir: path.join(dir, 'dados'), legado }), false);
  assert.equal(fs.readFileSync(path.join(dir, 'dados', 'privado.db'), 'utf8'), 'novo');
  assert.equal(fs.readFileSync(legado, 'utf8'), 'legado');
  assert.equal(adotarBancoLegado({ dir: path.join(dir, 'x'), legado: path.join(dir, 'nao-existe.db') }), false);
});
