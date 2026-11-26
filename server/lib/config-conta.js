import crypto from 'node:crypto';
import { FORMATOS_DATA } from './templates.js';

// Configuração da empresa (uma linha por conta, criada no primeiro acesso). Leitura única para quem precisa de
// nome da empresa, formato de data ou fuso (templates, régua, mensagens).
export { FORMATOS_DATA };
// Fusos do Brasil: o negócio é brasileiro; uma lista fechada evita nome de fuso inventado e dá um seletor simples.
export const FUSOS = Object.freeze([
  'America/Sao_Paulo', 'America/Noronha', 'America/Belem', 'America/Fortaleza', 'America/Recife', 'America/Araguaina', 'America/Maceio', 'America/Bahia',
  'America/Campo_Grande', 'America/Cuiaba', 'America/Santarem', 'America/Porto_Velho', 'America/Boa_Vista', 'America/Manaus', 'America/Eirunepe', 'America/Rio_Branco',
]);

const preparados = new WeakMap();
function sql(db) {
  if (!preparados.has(db)) {
    preparados.set(db, {
      ler: db.prepare('SELECT * FROM config_conta WHERE owner_id = ?'),
      criar: db.prepare('INSERT OR IGNORE INTO config_conta (owner_id, webhook_token) VALUES (?, ?)'),
    });
  }
  return preparados.get(db);
}

export const novoTokenWebhook = () => crypto.randomBytes(16).toString('hex');

export function lerConfig(db, dono) {
  const q = sql(db);
  let c = q.ler.get(dono);
  if (!c) { q.criar.run(dono, novoTokenWebhook()); c = q.ler.get(dono); }
  return c;
}
