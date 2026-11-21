import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { contraste, lerTemas } from './contraste.js';

const css = fs.readFileSync(new URL('../css/variables.css', import.meta.url), 'utf8');
const temas = lerTemas(css);

// Texto normal: WCAG AA = 4,5:1. Bordas de campos (componente de interface): 3:1.
const TEXTO = [
  ['fg', 'bg'], ['fg', 'surface'], ['fg', 'surface-2'],
  ['fg-muted', 'bg'], ['fg-muted', 'surface'], ['fg-muted', 'surface-2'],
  ['fg-subtle', 'bg'], ['fg-subtle', 'surface'],
  ['primary-fg', 'primary'], ['primary-fg', 'primary-hover'],
  ['primary-text', 'bg'], ['primary-text', 'surface'], ['primary-text', 'primary-soft'],
  ['success', 'surface'], ['success', 'success-soft'], ['warn', 'surface'], ['warn', 'warn-soft'], ['danger', 'surface'], ['danger', 'danger-soft'],
  ['fg', 'primary-soft'], ['fg', 'success-soft'], ['fg', 'warn-soft'], ['fg', 'danger-soft'],
];
const COMPONENTE = [['line-strong', 'surface'], ['line-strong', 'bg']];

for (const tema of ['light', 'dark']) {
  test(`tema ${tema}: todos os tokens existem e os dois temas têm as mesmas chaves`, () => {
    assert.deepEqual(Object.keys(temas[tema]).sort(), Object.keys(temas.light).sort());
    for (const [nome, rgb] of Object.entries(temas[tema])) assert.ok(rgb.every((n) => n >= 0 && n <= 255), nome);
  });

  test(`tema ${tema}: texto com contraste >= 4,5:1 (WCAG AA)`, () => {
    for (const [frente, fundo] of TEXTO) {
      const c = contraste(temas[tema][frente], temas[tema][fundo]);
      assert.ok(c >= 4.5, `${tema}: ${frente} sobre ${fundo} = ${c.toFixed(2)}:1 (mínimo 4,5)`);
    }
  });

  test(`tema ${tema}: bordas de campos com contraste >= 3:1`, () => {
    for (const [frente, fundo] of COMPONENTE) {
      const c = contraste(temas[tema][frente], temas[tema][fundo]);
      assert.ok(c >= 3, `${tema}: ${frente} sobre ${fundo} = ${c.toFixed(2)}:1 (mínimo 3)`);
    }
  });
}

test('o contraste calculado confere com valores conhecidos (preto×branco = 21:1)', () => {
  assert.equal(Math.round(contraste([0, 0, 0], [255, 255, 255])), 21);
  assert.ok(Math.abs(contraste([119, 119, 119], [255, 255, 255]) - 4.48) < 0.05);
});

test('o Tailwind só usa cores vindas dos tokens (sem cor fixa no config)', () => {
  const config = fs.readFileSync(new URL('../../tailwind.config.js', import.meta.url), 'utf8');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(config), 'cor hexadecimal fixa no tailwind.config.js');
  for (const nome of Object.keys(temas.light)) assert.ok(config.includes(`token('${nome}')`), `o token ${nome} não está ligado no tailwind.config.js`);
});
