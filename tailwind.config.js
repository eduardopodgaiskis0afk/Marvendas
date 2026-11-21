// Todas as cores vêm dos tokens em src/css/variables.css (tema claro/escuro por data-theme).
// Nada de cor fixa aqui: trocar a marca ou o tema é editar UM arquivo.
const token = (nome) => `rgb(var(--${nome}) / <alpha-value>)`;

export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: token('bg'),
        surface: { DEFAULT: token('surface'), 2: token('surface-2') },
        line: { DEFAULT: token('line'), strong: token('line-strong') },
        fg: { DEFAULT: token('fg'), muted: token('fg-muted'), subtle: token('fg-subtle') },
        primary: { DEFAULT: token('primary'), hover: token('primary-hover'), fg: token('primary-fg'), text: token('primary-text'), soft: token('primary-soft') },
        accent: token('accent'),
        success: { DEFAULT: token('success'), soft: token('success-soft') },
        warn: { DEFAULT: token('warn'), soft: token('warn-soft') },
        danger: { DEFAULT: token('danger'), soft: token('danger-soft') },
        overlay: token('overlay'),
      },
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'] },
      borderRadius: { xl: '0.75rem', '2xl': '1rem' },
      boxShadow: { cartao: '0 1px 2px rgb(var(--fg) / 0.05), 0 1px 3px rgb(var(--fg) / 0.04)', pop: '0 10px 30px rgb(var(--fg) / 0.14)' },
    },
  },
  plugins: [],
}
