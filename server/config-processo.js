import path from 'node:path';

// Isolamento de SEGREDOS por processo (T12). Cada processo só pode receber as chaves que ele usa:
//   api-adm       → só CHAVE_ADM (TOTP e e-mail do Super ADM)
//   api-app/worker → só as chaves de DADOS e do COFRE (decifram contatos e credenciais dos compradores)
// Se um processo nascer com a chave errada no ambiente, ele RECUSA subir. Assim, mesmo uma falha no Super ADM
// nunca encontra, na memória ou no ambiente, a chave que decifra dado de comprador.

export const CHAVES_DE_DADOS = Object.freeze([
  'CHAVE_DADOS', 'CHAVE_DADOS_ANTERIOR',
  'CHAVE_MESTRA', 'CHAVE_MESTRA_ANTERIOR', // nome antigo de CHAVE_DADOS (ainda aceito)
  'CHAVE_COFRE', 'CHAVE_COFRE_ANTERIOR',
  'MISTICPAY_CLIENT_ID', 'MISTICPAY_CLIENT_SECRET', // credencial do provedor de pagamento: só o api-app usa
]);
export const CHAVES_DO_ADM = Object.freeze(['CHAVE_ADM', 'CHAVE_ADM_ANTERIOR']);

export function verificarAmbiente(processo, env = process.env) {
  const proibidas = processo === 'adm' ? CHAVES_DE_DADOS : CHAVES_DO_ADM;
  const presentes = proibidas.filter((nome) => env[nome]);
  if (presentes.length > 0) {
    throw new Error(
      `O processo "${processo}" NÃO pode receber ${presentes.join(', ')} (isolamento de segredos). ` +
      `Remova do ambiente deste processo${processo === 'adm' ? ' e use o arquivo .env.adm' : ''}.`
    );
  }
}

// Diretório dos bancos (DB_DIR, relativo à pasta do servidor). Em produção, dê a cada processo permissão de
// sistema só sobre os arquivos dele (o api-adm não deve ler privado.db): veja docs/arquitetura-isolamento.md.
export function diretorioDeDados(base, env = process.env) {
  return path.resolve(base, env.DB_DIR || 'dados');
}

// Banco legado (recarga.db, de antes da T12) que deve virar o privado.db. SEGURANÇA: só é adotado no local
// PADRÃO (quando DB_DIR não foi definido) ou quando DB_LEGADO é informado de propósito. Com um DB_DIR
// personalizado (testes, scripts, outro ambiente) NUNCA se mexe no recarga.db: ele pode ser um banco real.
export function caminhoLegado(base, env = process.env) {
  if (env.DB_LEGADO) return path.resolve(base, env.DB_LEGADO);
  return env.DB_DIR ? null : path.resolve(base, 'recarga.db');
}

export const portaDe = (valor, padrao) => (valor === undefined || valor === '' ? padrao : Number(valor));

// Libera o Evolution em http://localhost (anti-SSRF desligado para o endereço do Evolution). SÓ para desenvolvimento: com NODE_ENV=production
// a variável é ignorada. Use com a Evolution rodando nesta máquina (Docker em http://localhost:8080).
export const evolutionLocalPermitido = (env = process.env) => env.NODE_ENV !== 'production' && env.EVOLUTION_PERMITIR_LOCAL === '1';

// Banco de pagamento FALSO (sem dinheiro) e rota "simular pagamento": existem só para testes automatizados. Precisam ser pedidos
// EXPLICITAMENTE e nunca valem em produção. Sem eles, a venda/renovação responde que o pagamento não está configurado.
export const bancoFalsoPermitido = (env = process.env) => env.NODE_ENV !== 'production' && env.BANCO_FAKE === 'true';
export const simulacaoPagamentoPermitida = (env = process.env) => env.NODE_ENV !== 'production' && env.BANCO_SIMULADO === 'true';
