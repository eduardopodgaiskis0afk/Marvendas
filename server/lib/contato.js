// Normaliza o campo "contato" (telefone OU e-mail) no servidor.
// Telefone vira E.164 (+5511999999999), formato aceito por WhatsApp/APIs e bom para deduplicar.
// Devolve { valor } (valor === null quando vazio) ou { erro }.

// DDDs válidos no Brasil (ANATEL)
const DDDS_BR = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38,
  41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69,
  71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MSG_ERRO = 'Informe um telefone com DDD (ex.: (11) 91234-5678) ou um e-mail válido.';

function telefoneBrasil(digitos) {
  let d = digitos;
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2); // já veio com o código do país
  else if (d.length >= 11 && d.startsWith('0')) d = d.slice(1); // prefixo de operadora (0 + DDD)
  if (d.length !== 10 && d.length !== 11) return null;
  if (!DDDS_BR.has(Number(d.slice(0, 2)))) return null;
  const numero = d.slice(2);
  // celular: 9 dígitos começando em 9; fixo: 8 dígitos começando em 2–5
  if (numero.length === 9 && numero[0] !== '9') return null;
  if (numero.length === 8 && !/[2-5]/.test(numero[0])) return null;
  return `+55${d}`;
}

export function normalizarContato(entrada) {
  if (entrada === undefined || entrada === null) return { valor: null };
  if (typeof entrada !== 'string') return { erro: MSG_ERRO };

  const texto = entrada.trim();
  if (texto === '') return { valor: null };
  if (texto.length > 254) return { erro: MSG_ERRO };

  if (texto.includes('@')) {
    return REGEX_EMAIL.test(texto) ? { valor: texto.toLowerCase() } : { erro: MSG_ERRO };
  }

  // Só aceita dígitos e a pontuação comum de telefone; letras e outros símbolos são rejeitados
  if (!/^\+?[\d\s().-]+$/.test(texto)) return { erro: MSG_ERRO };
  const digitos = texto.replace(/\D/g, '');

  if (texto.startsWith('+')) {
    if (digitos.startsWith('55')) {
      const br = telefoneBrasil(digitos);
      return br ? { valor: br } : { erro: MSG_ERRO };
    }
    // Outros países: E.164 permite de 8 a 15 dígitos e não começa com 0
    return /^[1-9]\d{7,14}$/.test(digitos) ? { valor: `+${digitos}` } : { erro: MSG_ERRO };
  }

  const br = telefoneBrasil(digitos);
  return br ? { valor: br } : { erro: MSG_ERRO };
}
