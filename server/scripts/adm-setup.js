import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { abrirBancos } from '../bancos.js';
import { diretorioDeDados, verificarAmbiente } from '../config-processo.js';
import { carregarChaveAdm, criarCriptoAdm } from '../adm/chave-adm.js';
import { criarNucleo, ErroSetup } from '../adm/nucleo.js';
import { CUSTO_PRODUCAO } from '../adm/senha.js';
import { gerarSegredo, uriOtpauth } from '../adm/totp.js';
import { criarLogger } from '../lib/logger.js';
import { exigirTerminal, perguntar, perguntarOculto } from './terminal.js';

// `npm run adm:setup` — cria o Super ADM UMA vez. Nada de credencial no código: usuário, senha, e-mail e o segredo
// do 2FA nascem aqui, digitados por você, e a chave de resgate aparece uma única vez. Depois do setup o comando
// recusa rodar de novo (a conta fica travada; para recuperar acesso há o painel de segurança e `adm:resgate`).
verificarAmbiente('adm');
exigirTerminal();

const DOIS_FATORES = process.env.ADM_2FA === 'ligado';
const PASTA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCAO = process.env.NODE_ENV === 'production';
const logger = criarLogger();
const { adm } = abrirBancos({ dir: diretorioDeDados(PASTA), processo: 'adm' });
const cripto = criarCriptoAdm(carregarChaveAdm({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-adm-dev'), logger }));
const nucleo = criarNucleo({ adm, cripto, custo: PRODUCAO ? CUSTO_PRODUCAO : Number(process.env.BCRYPT_COST) || CUSTO_PRODUCAO });

if (nucleo.configurado()) {
  console.error('O Super ADM já está configurado. Este comando só roda uma vez.');
  process.exit(1);
}

console.log('\n=== Configuração do Super ADM ===\nVocê vai definir usuário, senha forte, e-mail oficial e o 2FA (aplicativo autenticador).\n');
try {
  const username = (await perguntar('Usuário (não use "admin"): ')).trim();
  const email = (await perguntar('E-mail oficial de recuperação (ex.: seu Gmail): ')).trim();
  const senha = await perguntarOculto('Senha (mínimo 14 caracteres; uma frase longa é ótima): ');
  const repete = await perguntarOculto('Repita a senha: ');
  if (senha !== repete) throw new ErroSetup('As senhas não conferem.');

  const segredoTotp = gerarSegredo();
  let codigoTotp = '';
  if (DOIS_FATORES) {
    const uri = uriOtpauth({ segredo: segredoTotp, conta: username });
    console.log('\nEscaneie este QR no aplicativo autenticador (Google Authenticator, Authy, 1Password...):\n');
    console.log(await QRCode.toString(uri, { type: 'terminal', small: true }));
    console.log(`Se não conseguir escanear, digite o código manualmente no aplicativo: ${segredoTotp}\n`);
    codigoTotp = (await perguntar('Digite o código de 6 dígitos que o aplicativo mostra agora: ')).trim();
  } else {
    console.log('\n(2FA desligado nesta fase: o acesso é só usuário e senha. Para ligar depois: ADM_2FA=ligado e `npm run adm:resgate`.)');
  }

  const { chaves } = await nucleo.instalar({ username, senha, email, segredoTotp, codigoTotp, exigirTotp: DOIS_FATORES });

  console.log('\nSuper ADM configurado.\n');
  console.log('=== CHAVES DE RESGATE (aparecem UMA ÚNICA VEZ) ===');
  console.log('Imprima ou anote e guarde FORA deste computador (cofre, papel). Cada chave vale uma vez.');
  console.log('Elas recuperam só o fator perdido (aplicativo OU e-mail), nunca substituem os dois.\n');
  for (const { numero, chave } of chaves) console.log(`  ${String(numero).padStart(2, ' ')}.  ${chave}`);
  console.log('\nGuarde também em segurança: CHAVE_ADM (variável de ambiente do processo api-adm).');
  console.log('Pronto. Suba o processo com `npm run start:adm` e entre pela rota restrita.\n');
} catch (erro) {
  console.error(`\nSetup NÃO concluído: ${erro instanceof ErroSetup || erro.message === 'Cancelado.' ? erro.message : 'erro inesperado (nada foi gravado).'}`);
  process.exitCode = 1;
}
