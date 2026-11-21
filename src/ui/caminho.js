// Caminhos internos do painel (History API). Nunca navega para fora do site: caminho externo vira "/".

export function caminhoSeguro(c) {
  if (typeof c !== 'string' || c.length === 0 || c.length > 200) return '/';
  if (!c.startsWith('/') || c.startsWith('//') || c.includes('\\')) return '/';
  if ([...c].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127) || /%0[ad]/i.test(c) || /%2f%2f/i.test(c)) return '/';
  return c;
}

// "/clientes/?x=1#y" → "/clientes" se estiver na lista; senão null.
export function casar(caminho, conhecidos) {
  const limpo = String(caminho).split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  return conhecidos.includes(limpo) ? limpo : null;
}
