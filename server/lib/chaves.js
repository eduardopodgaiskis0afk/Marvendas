import crypto from 'node:crypto';
import fs from 'node:fs';
import { chavesDoAmbiente } from './cripto.js';

// Decide de onde vem a chave mestra dos dados pessoais.
//  - CHAVE_MESTRA no ambiente: sempre usada (é assim que se roda em produção).
//  - Produção sem CHAVE_MESTRA: o servidor NÃO sobe (nunca gera chave sozinho: dados cifrados com uma chave
//    que some no próximo deploy seriam perdidos).
//  - Desenvolvimento sem CHAVE_MESTRA: gera uma chave e guarda em `arquivoDev` (ignorado pelo git),
//    para os dados de teste continuarem legíveis entre reinícios. Esse arquivo é só para dev.
export function carregarChaves({ env = process.env, producao, arquivoDev, logger }) {
  if (env.CHAVE_DADOS || env.CHAVE_MESTRA) return chavesDoAmbiente(env);

  if (producao) {
    throw new Error(
      'CHAVE_DADOS (ou CHAVE_MESTRA, nome antigo) é obrigatória em produção. Gere com: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))" ' +
      'e guarde em um cofre/variável de ambiente (perder a chave = perder os contatos).'
    );
  }

  let chave = fs.existsSync(arquivoDev) ? fs.readFileSync(arquivoDev, 'utf8').trim() : '';
  if (!chave) {
    chave = crypto.randomBytes(32).toString('base64');
    fs.writeFileSync(arquivoDev, `${chave}\n`, { mode: 0o600 });
    logger?.warn('chave_dev_gerada', { aviso: 'CHAVE_MESTRA ausente: chave de DESENVOLVIMENTO criada em arquivo local. Não use em produção.' });
  }
  return { chave, chaveAnterior: env.CHAVE_DADOS_ANTERIOR || env.CHAVE_MESTRA_ANTERIOR || undefined };
}
