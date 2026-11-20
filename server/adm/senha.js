import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

// Senha do Super ADM: política forte + bcrypt.
// - O bcrypt só lê 72 bytes: uma frase longa teria o final ignorado em silêncio. Por isso a senha passa antes por
//   SHA-256 (base64, 44 caracteres): toda a senha conta, e o resultado nunca contém o byte nulo.
// - Aceita FRASES (espaços permitidos). Sem regras de "precisa de maiúscula e símbolo": comprimento e imprevisibilidade
//   importam mais, e a política abaixo recusa o que é previsível.

export const CUSTO_PRODUCAO = 14;
export const TAMANHO_MIN = 14;
export const TAMANHO_MAX = 256;

const prehash = (senha) => crypto.createHash('sha256').update(String(senha), 'utf8').digest('base64');

// Senhas (já com 14+ caracteres) que aparecem em todas as listas de vazamento ou são padrão do teclado/idioma.
// A comparação ignora maiúsculas, espaços e pontuação. Não substitui uma lista grande (HIBP), mas fecha o óbvio.
const COMUNS = [
  '12345678901234', '123456789012345', '1234567890123456', 'qwertyuiopasdf', 'qwertyuiopasdfghjkl', 'asdfghjklzxcvb',
  'passwordpassword', 'password123456', 'password1234567', 'senhasenhasenha', 'senha123456789', 'senha1234567890',
  'administrador123', 'administrator123', 'superadministrador', 'superadmin12345', 'superadmin123456', 'meusistema123456',
  'brasilbrasilbrasil', 'abcdefghijklmnop', 'abcdefghijklmn', 'iloveyouiloveyou', 'eusouosuperadmin', 'trocaresenha123',
  'mudar1234567890', 'changemechangeme', 'letmeinletmein', 'welcome1234567', 'recarga123456789', 'recargaadmin123',
];
const normalizar = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const SET_COMUNS = new Set(COMUNS.map(normalizar));

// Devolve null se a senha é aceitável; senão, a mensagem do motivo. `proibidos` = trechos que não podem aparecer
// (usuário, e-mail), para evitar a senha "derivada" do próprio login.
export function validarPolitica(senha, { proibidos = [] } = {}) {
  if (typeof senha !== 'string') return 'Senha inválida.';
  if (senha.length < TAMANHO_MIN) return `Use pelo menos ${TAMANHO_MIN} caracteres (uma frase longa é melhor que uma senha curta cheia de símbolos).`;
  if (senha.length > TAMANHO_MAX) return `Use no máximo ${TAMANHO_MAX} caracteres.`;
  if ([...senha].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return 'A senha não pode ter caracteres de controle.';
  const n = normalizar(senha);
  if (new Set(n).size < 6) return 'A senha é repetitiva demais: misture mais caracteres diferentes.';
  if (SET_COMUNS.has(n)) return 'Essa senha é muito comum. Escolha outra.';
  // sequências óbvias (123456…, abcdef…, qwerty…): a maior parte da senha é uma sequência
  const seq = 'abcdefghijklmnopqrstuvwxyz0123456789qwertyuiopasdfghjklzxcvbnm';
  if (n.length > 0 && (seq.includes(n) || seq.split('').reverse().join('').includes(n))) return 'A senha é uma sequência previsível.';
  for (const p of proibidos) {
    const np = normalizar(p);
    if (np.length >= 3 && n.includes(np)) return 'A senha não pode conter seu usuário ou e-mail.';
  }
  return null;
}

export const gerarHash = (senha, custo) => bcrypt.hash(prehash(senha), custo);

export function conferir(senha, hash) {
  return bcrypt.compare(prehash(senha), hash);
}

export const precisaRehash = (hash, custo) => bcrypt.getRounds(hash) < custo;

// Hash de mentira com o MESMO custo: quem tenta um usuário inexistente gasta o mesmo tempo (resposta neutra).
export const hashFalso = (custo) => bcrypt.hashSync(prehash(crypto.randomBytes(16).toString('hex')), custo);
