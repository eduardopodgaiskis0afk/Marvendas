import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBancos } from '../bancos.js';
import { caminhoLegado, diretorioDeDados, verificarAmbiente } from '../config-processo.js';
import { ErroUsoProprio, designarUsoProprio } from '../lib/uso-proprio.js';
import { exigirTerminal, perguntar } from './terminal.js';

// `npm run conta:uso-proprio` — escolhe QUAL conta de comprador é o seu ambiente de uso próprio (a que o botão
// "Meu ambiente" do Super ADM abre). Roda NO SERVIDOR, no processo do app: é de propósito que não existe rota para
// isso, assim nem um Super ADM comprometido consegue apontar a ponte para a conta de outro comprador.
verificarAmbiente('app');
exigirTerminal();

const PASTA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (caminhoLegado(PASTA) && !process.env.DB_DIR) {
  // o banco antigo (recarga.db) só é adotado pela subida normal do app; aqui não mexemos em arquivo de ninguém
  console.log('Aviso: se você ainda usa o recarga.db antigo, suba o app uma vez (dev:tudo) antes, para ele virar dados/privado.db.');
}
const { privado, plataforma } = abrirBancos({ dir: diretorioDeDados(PASTA), processo: 'app' });

try {
  console.log('\n=== Conta de uso próprio ===\nÉ a conta de comprador (administrador) que você usa como o seu próprio negócio.\n');
  const email = (await perguntar('E-mail dessa conta: ')).trim();
  const r = designarUsoProprio({ db: privado, plataforma, email });
  console.log(`\nPronto: a conta #${r.contaId} (${r.nome}) é a sua conta de uso próprio. Ela passa a ficar sempre ATIVA.`);
  console.log('No Super ADM, "Meu ambiente" agora abre esta conta.\n');
} catch (erro) {
  console.error(`\nNão foi possível: ${erro instanceof ErroUsoProprio ? erro.message : 'erro inesperado (nada foi alterado).'}`);
  process.exitCode = 1;
}
