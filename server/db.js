import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

// Padrão = migrações do banco PRIVADO (o app atual). Os outros bancos passam a própria pasta (veja bancos.js).
const PASTA_MIGRACOES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations', 'privado');

// Aplica, em ordem, as migrações *.sql ainda não registradas. Cada uma roda em transação:
// se falhar, nada dela fica aplicado. Rodar de novo não faz nada (idempotente).
export function migrar(db, pasta = PASTA_MIGRACOES) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      nome        TEXT PRIMARY KEY,
      aplicada_em TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const jaAplicadas = new Set(
    db.prepare('SELECT nome FROM schema_migrations').all().map((linha) => linha.nome)
  );
  const registrar = db.prepare('INSERT INTO schema_migrations (nome) VALUES (?)');

  const arquivos = fs.readdirSync(pasta).filter((f) => f.endsWith('.sql')).sort();
  const aplicadas = [];

  for (const arquivo of arquivos) {
    if (jaAplicadas.has(arquivo)) continue;
    const sql = fs.readFileSync(path.join(pasta, arquivo), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      registrar.run(arquivo);
      db.exec('COMMIT');
      aplicadas.push(arquivo);
    } catch (erro) {
      db.exec('ROLLBACK');
      throw new Error(`Falha na migração ${arquivo}: ${erro.message}`, { cause: erro });
    }
  }
  return aplicadas;
}

// Defesa em profundidade contra "escapar" do banco: mesmo que alguma consulta futura monte SQL de forma insegura,
// a conexão recusa ATTACH (abrir OUTRO arquivo, como o privado.db a partir do processo do Super ADM), DETACH,
// extensões nativas e VACUUM INTO. O código da aplicação só usa consultas parametrizadas fixas, então nada disso
// é necessário. A barreira principal continua sendo a separação dos arquivos e das permissões do sistema.
const SQL_PROIBIDO = /\b(attach|detach|load_extension|vacuum\s+into)\b/i;
function restringirSql(db) {
  const exec = db.exec.bind(db);
  const prepare = db.prepare.bind(db);
  const verificar = (sql) => {
    if (SQL_PROIBIDO.test(String(sql))) throw new Error('Comando SQL não permitido neste banco.');
  };
  db.exec = (sql) => { verificar(sql); return exec(sql); };
  db.prepare = (sql) => { verificar(sql); return prepare(sql); };
  return db;
}

// Abre o banco com os PRAGMAs de segurança/concorrência e aplica as migrações.
export function abrirBanco(caminho, pasta) {
  const db = new DatabaseSync(caminho);
  db.exec('PRAGMA foreign_keys = ON');   // por conexão; sem isso as FKs não são checadas
  db.exec('PRAGMA busy_timeout = 5000'); // espera até 5s em vez de falhar com "database is locked"
  db.exec('PRAGMA journal_mode = WAL');  // leitores não bloqueiam o escritor (webhook + worker)
  migrar(db, pasta);
  return restringirSql(db); // só depois das migrações
}
