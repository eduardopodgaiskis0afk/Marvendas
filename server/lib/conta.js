// Validação de nome/e-mail/senha, compartilhada entre o cadastro público e a criação de operadores.
export const SENHA_MAX_BYTES = 72; // limite real do bcrypt: acima disso ele ignora o resto em silêncio
export const EMAIL_MAX = 254;
const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const emailValido = (email) =>
  typeof email === 'string' && email.trim().length <= EMAIL_MAX && REGEX_EMAIL.test(email.trim());

// Política da senha (a mesma no cadastro, na redefinição e na troca). Devolve a mensagem de erro ou null.
export function validarSenha(senha) {
  if (typeof senha !== 'string' || senha.length < 8) return 'A senha precisa ter 8 ou mais caracteres.';
  if (Buffer.byteLength(senha, 'utf8') > SENHA_MAX_BYTES) return 'A senha pode ter no máximo 72 caracteres.';
  return null;
}

// Devolve { dados: { nome, email, senha } } (nome/e-mail já normalizados) ou { erro }.
export function validarNovaConta(corpo) {
  const { nome, email, senha } = corpo ?? {};

  if (typeof nome !== 'string' || nome.trim().split(/\s+/).length < 2 || nome.trim().length > 100) {
    return { erro: 'Informe seu nome e sobrenome.' };
  }
  if (!emailValido(email)) return { erro: 'Digite um e-mail válido.' };
  const erroSenha = validarSenha(senha);
  if (erroSenha) return { erro: erroSenha };
  return { dados: { nome: nome.trim(), email: email.trim().toLowerCase(), senha } };
}
