// Contraste WCAG 2.x entre duas cores "R G B" (0–255). Usado pelo teste dos tokens do design system.
const canal = (c) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export const luminancia = ([r, g, b]) => 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);

export function contraste(a, b) {
  const la = luminancia(a);
  const lb = luminancia(b);
  const [claro, escuro] = la >= lb ? [la, lb] : [lb, la];
  return (claro + 0.05) / (escuro + 0.05);
}

// Lê os blocos de tema do CSS: { light: { fg: [r,g,b], ... }, dark: { ... } }
export function lerTemas(css) {
  const blocos = { light: /:root,\s*:root\[data-theme='light'\]\s*\{([^}]*)\}/, dark: /:root\[data-theme='dark'\]\s*\{([^}]*)\}/ };
  const saida = {};
  for (const [tema, regex] of Object.entries(blocos)) {
    const m = regex.exec(css);
    if (!m) throw new Error(`Bloco do tema "${tema}" não encontrado em variables.css`);
    saida[tema] = {};
    for (const [, nome, r, g, b] of m[1].matchAll(/--([a-z0-9-]+):\s*(\d+)\s+(\d+)\s+(\d+)\s*;/g)) saida[tema][nome] = [Number(r), Number(g), Number(b)];
  }
  return saida;
}
