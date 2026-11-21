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

// Prefixo de montagem do painel (ex.: "/area"): as telas pensam em "/clientes"; aqui se soma e se remove o prefixo.
export function relativoDe(real, prefixo) {
  if (prefixo && (real === prefixo || real.startsWith(`${prefixo}/`))) return real.slice(prefixo.length) || '/';
  return real;
}
export function alvoDe(relativo, prefixo) {
  const r = caminhoSeguro(relativo);
  if (!prefixo) return r;
  return r === '/' ? prefixo : `${prefixo}${r}`;
}
