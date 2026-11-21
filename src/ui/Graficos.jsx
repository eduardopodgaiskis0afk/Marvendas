import { escalaBarras, posicaoY } from './grafico.js';

// Gráfico de barras em SVG próprio (sem biblioteca). Acessível: o desenho é decorativo (aria-hidden) e uma lista
// só para leitores de tela traz os mesmos números. Estado vazio mostra a grade e a mensagem, nunca "Infinity".
const COR = { primario: 'fill-primary', sucesso: 'fill-success', alerta: 'fill-warn', perigo: 'fill-danger', neutro: 'fill-fg-subtle' };

export default function GraficoBarras({ dados, formatar = (n) => String(n), titulo, altura = 220, mensagemVazia = 'Ainda não há dados para mostrar.' }) {
  const largura = 560;
  const margem = { topo: 16, base: 30, esq: 48, dir: 8 };
  const util = { l: largura - margem.esq - margem.dir, a: altura - margem.topo - margem.base };
  const escala = escalaBarras(dados.map((d) => d.valor));
  const vazio = dados.every((d) => !Number.isFinite(d.valor) || d.valor === 0);
  const passoX = util.l / Math.max(dados.length, 1);
  const larguraBarra = Math.min(48, passoX * 0.6);
  const zero = margem.topo + posicaoY(0, escala, util.a);

  return (
    <figure className="w-full">
      <svg viewBox={`0 0 ${largura} ${altura}`} className="h-auto w-full" aria-hidden="true">
        {escala.ticks.map((t) => {
          const y = margem.topo + posicaoY(t, escala, util.a);
          return (
            <g key={t}>
              <line x1={margem.esq} x2={largura - margem.dir} y1={y} y2={y} className={t === 0 ? 'stroke-line-strong' : 'stroke-line'} strokeWidth="1" />
              <text x={margem.esq - 8} y={y + 4} textAnchor="end" className="fill-fg-subtle" fontSize="11">{formatar(t)}</text>
            </g>
          );
        })}
        {dados.map((d, i) => {
          const v = Number.isFinite(d.valor) ? d.valor : 0;
          const y = margem.topo + posicaoY(v, escala, util.a);
          const x = margem.esq + passoX * i + (passoX - larguraBarra) / 2;
          return (
            <g key={d.rotulo}>
              {v !== 0 && <rect x={x} y={Math.min(y, zero)} width={larguraBarra} height={Math.max(Math.abs(zero - y), 2)} rx="4" className={COR[d.tom] ?? COR.primario} />}
              <text x={x + larguraBarra / 2} y={altura - 10} textAnchor="middle" className="fill-fg-muted" fontSize="11">{d.rotulo}</text>
            </g>
          );
        })}
      </svg>
      {vazio && <p className="-mt-2 text-center text-sm text-fg-subtle">{mensagemVazia}</p>}
      <figcaption className="sr-only">
        {titulo}: {dados.map((d) => `${d.rotulo} ${formatar(Number.isFinite(d.valor) ? d.valor : 0)}`).join('; ')}
      </figcaption>
    </figure>
  );
}

// Barras horizontais em HTML/CSS: rótulo à esquerda, barra proporcional ao maior valor, número à direita.
// Boas para poucas categorias com nomes longos e para cartões estreitos. Sem dado: barras vazias e a mensagem.
// Classes completas (o Tailwind só gera o que enxerga escrito por inteiro no código)
const FUNDO = { primario: 'bg-primary', sucesso: 'bg-success', alerta: 'bg-warn', perigo: 'bg-danger', neutro: 'bg-fg-subtle' };

export function BarrasHorizontais({ dados, formatar = (n) => String(n), titulo, mensagemVazia = 'Ainda não há dados para mostrar.' }) {
  const valores = dados.map((d) => (Number.isFinite(d.valor) && d.valor > 0 ? d.valor : 0));
  const maior = Math.max(0, ...valores);
  const vazio = maior === 0;
  return (
    <figure>
      <ul className="space-y-3" aria-label={titulo}>
        {dados.map((d, i) => (
          <li key={d.rotulo} className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 text-sm">
            <span className="truncate text-fg-muted">{d.rotulo}</span>
            <span className="h-3 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
              <span className={`block h-full rounded-full ${FUNDO[d.tom] ?? FUNDO.primario}`} style={{ width: `${vazio ? 0 : (valores[i] / maior) * 100}%` }} />
            </span>
            <span className="min-w-8 text-right font-semibold text-fg">{formatar(valores[i])}</span>
          </li>
        ))}
      </ul>
      {vazio && <p className="mt-4 text-center text-sm text-fg-subtle">{mensagemVazia}</p>}
    </figure>
  );
}
