import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { abrirBancos } from '../bancos.js';
import { diretorioDeDados, verificarAmbiente } from '../config-processo.js';
import { carregarChaveAdm, criarCriptoAdm } from '../adm/chave-adm.js';
import { criarEventos } from '../adm/eventos.js';
import { criarNucleo, ErroSetup } from '../adm/nucleo.js';
import { CUSTO_PRODUCAO } from '../adm/senha.js';
import { gerarSegredo, uriOtpauth } from '../adm/totp.js';
import { criarLogger } from '../lib/logger.js';
import { exigirTerminal, perguntar, perguntarOculto } from './terminal.js';

// `npm run adm:resgate` — último recurso (perdeu e-mail, aplicativo E chaves). Só roda NO SERVIDOR, com acesso ao
// banco e à CHAVE_ADM: quem chega aqui já tem controle da máquina. Redefine senha, e-mail e 2FA, gera um lote novo
// de chaves de resgate (o antigo morre), derruba todas as sessões e deixa o registro no histórico de segurança.
verificarAmbiente('adm');
exigirTerminal();

const DOIS_FATORES = process.env.ADM_2FA === 'ligado';
const PASTA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRODUCAO = process.env.NODE_ENV === 'production';
const { adm } = abrirBancos({ dir: diretorioDeDados(PASTA), processo: 'adm' });
const cripto = criarCriptoAdm(carregarChaveAdm({ producao: PRODUCAO, arquivoDev: path.join(PASTA, '.chave-adm-dev'), logger: criarLogger() }));
const nucleo = criarNucleo({ adm, cripto, custo: PRODUCAO ? CUSTO_PRODUCAO : Number(process.env.BCRYPT_COST) || CUSTO_PRODUCAO });
const eventos = criarEventos(adm);

if (!nucleo.configurado()) { console.error('O Super ADM ainda não foi configurado. Rode `npm run adm:setup`.'); process.exit(1); }

console.log('\n=== RESGATE DO SUPER ADM (acesso ao servidor) ===');
console.log('Isto redefine senha, e-mail oficial e 2FA, e invalida TODAS as sessões e chaves de resgate atuais.\n');
try {
  if ((await perguntar('Digite RESGATAR para continuar: ')).trim() !== 'RESGATAR') throw new ErroSetup('Cancelado.');
  const emailNovo = (await perguntar('Novo e-mail oficial (Enter mantém o atual): ')).trim();
  const senha = await perguntarOculto('Nova senha (mínimo 14 caracteres): ');
  if (senha !== await perguntarOculto('Repita a senha: ')) throw new ErroSetup('As senhas não conferem.');

  const segredoTotp = gerarSegredo();
  let codigoTotp = '';
  if (DOIS_FATORES) {
    const usuario = adm.prepare('SELECT username FROM adm_usuario WHERE id = 1').get().username;
    console.log('\nEscaneie o QR no aplicativo autenticador (substitui o antigo):\n');
    console.log(await QRCode.toString(uriOtpauth({ segredo: segredoTotp, conta: usuario }), { type: 'terminal', small: true }));
    console.log(`Código manual: ${segredoTotp}\n`);
    codigoTotp = (await perguntar('Código de 6 dígitos que o aplicativo mostra agora: ')).trim();
  }

  const { chaves } = await nucleo.resgatarNoServidor({ senha, emailNovo: emailNovo || undefined, segredoTotp, codigoTotp, exigirTotp: DOIS_FATORES });
  adm.prepare("UPDATE adm_sessoes SET revogada_em = ?, motivo_revogacao = 'resgate no servidor' WHERE revogada_em IS NULL").run(new Date().toISOString());
  eventos.registrar({ tipo: 'resgate_servidor', detalhe: 'senha, 2FA e chaves refeitos pelo comando adm:resgate' });

  console.log('\nResgate concluído. Todas as sessões foram encerradas.\n');
  console.log('=== NOVAS CHAVES DE RESGATE (aparecem UMA ÚNICA VEZ; as antigas não valem mais) ===\n');
  for (const { numero, chave } of chaves) console.log(`  ${String(numero).padStart(2, ' ')}.  ${chave}`);
  console.log('');
} catch (erro) {
  console.error(`\nResgate NÃO concluído: ${erro instanceof ErroSetup || erro.message === 'Cancelado.' ? erro.message : 'erro inesperado (nada foi alterado).'}`);
  process.exitCode = 1;
}
