import crypto from 'node:crypto';
import fs from 'node:fs';
import { criarCripto } from '../lib/cripto.js';

// CHAVE_ADM protege o segredo TOTP e o e-mail oficial do Super ADM dentro do adm.db. É uma chave DIFERENTE das de
// dados de comprador (que este processo nem pode receber, veja config-processo.js).
//  - Produção sem CHAVE_ADM: NÃO sobe (nunca gera chave sozinho: sem ela o 2FA do dono ficaria ilegível).
//  - Desenvolvimento: gera e guarda em `arquivoDev` (fora do git), só para os testes locais.
export function carregarChaveAdm({ env = process.env, producao, arquivoDev, logger }) {
  if (env.CHAVE_ADM) return { chave: env.CHAVE_ADM, chaveAnterior: env.CHAVE_ADM_ANTERIOR || undefined };
  if (producao) {
    throw new Error(
      'CHAVE_ADM é obrigatória em produção. Gere com: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))" ' +
      'e guarde fora do repositório (perder a chave = refazer o setup do Super ADM).'
    );
  }
  let chave = fs.existsSync(arquivoDev) ? fs.readFileSync(arquivoDev, 'utf8').trim() : '';
  if (!chave) {
    chave = crypto.randomBytes(32).toString('base64');
    fs.writeFileSync(arquivoDev, `${chave}\n`, { mode: 0o600 });
    logger?.warn('chave_adm_dev_gerada', { aviso: 'CHAVE_ADM ausente: chave de DESENVOLVIMENTO criada em arquivo local. Não use em produção.' });
  }
  return { chave, chaveAnterior: env.CHAVE_ADM_ANTERIOR || undefined };
}

// Cifra/decifra com a chave do ADM. O AAD amarra cada valor ao seu campo: o segredo TOTP copiado para a coluna do
// e-mail (ou vice-versa) não decifra.
export const criarCriptoAdm = (chaves) => criarCripto(chaves);
export const AAD = Object.freeze({ totp: 'adm:totp', totpPendente: 'adm:totp-pendente', email: 'adm:email', emailPendente: 'adm:email-pendente' });
