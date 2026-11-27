import { criarEvolutionTeste } from '../dev/evolution-teste.js';

// `npm run evolution:teste` — sobe o Evolution DE TESTE no seu computador (veja dev/evolution-teste.js). Só para desenvolvimento.
if (process.env.NODE_ENV === 'production') {
  console.error('O Evolution de teste não roda em produção.');
  process.exit(1);
}
const PORTA = Number(process.env.EVOLUTION_TESTE_PORTA) || 8080;
const CHAVE = process.env.EVOLUTION_TESTE_CHAVE || 'chave-teste-local';
const INSTANCIA = process.env.EVOLUTION_TESTE_INSTANCIA || 'minha_instancia';
const AUTO = process.env.EVOLUTION_TESTE_AUTO_MS === undefined ? 8000 : Number(process.env.EVOLUTION_TESTE_AUTO_MS);

const evo = criarEvolutionTeste({ chave: CHAVE, instancia: INSTANCIA, autoConectarMs: AUTO, escrever: (l) => console.log(`[evolution-teste] ${l}`) });
const porta = await evo.iniciar(PORTA);
console.log(`
=== Evolution DE TESTE rodando (não é o Evolution real; nada sai para o WhatsApp) ===
Preencha no sistema (aba WhatsApp > Configuração do QR Code):
  Endereço da instância:  http://localhost:${porta}
  Nome da instância:      ${INSTANCIA}
  Chave (Configurações > Chave do WhatsApp (Evolution)):  ${CHAVE}
Controles: http://localhost:${porta}/_teste/conectar  (faz de conta que o QR foi lido)
           http://localhost:${porta}/_teste/queda     (derruba a conexão, para testar "Seu WhatsApp foi desconectado")
${AUTO > 0 ? `O QR "conecta sozinho" ${Math.round(AUTO / 1000)} s depois de gerado.` : 'Conexão automática desligada: use /_teste/conectar.'}
`);
process.on('SIGINT', () => { evo.parar().then(() => process.exit(0)); });
process.on('SIGTERM', () => { evo.parar().then(() => process.exit(0)); });
