// El fondo de Ticket por dentro: el mesón del acceso, quieto, detrás del área de trabajo. Que sea solo adorno (oculto
// al lector de pantalla, sin puntero, fijo y fuera de la impresión), que no se mueva y que no traiga colores sueltos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CounterBackground } from '../app/fondo-meson';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const bloque = (hoja: string, selector: string) =>
  hoja.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';

test('el HTML del servidor trae el fondo escondido del lector de pantalla y sin nada que enfocar', () => {
  const html = renderToStaticMarkup(createElement(CounterBackground));
  assert.match(html, /^<div class="fondo-meson" aria-hidden="true">/);
  assert.match(html, /class="fondo-meson-foco"/);
  // El patrón es el mismo del acceso (TicketStubPattern de app/talon.tsx), no una copia.
  assert.match(html, /class="talon-fondo"[\s\S]*<pattern id="talon-fondo-patron"/);
  for (const svg of html.match(/<svg[^>]*>/g) ?? []) assert.match(svg, /aria-hidden="true"[^>]*focusable="false"/);
  assert.doesNotMatch(html, /<(a|button|input)\b|tabindex/, 'nada que se pueda enfocar');
  assert.doesNotMatch(html, /\sstyle="/, 'sin estilos en línea: todo sale de la hoja');
});

test('reutiliza el patrón del acceso y no dibuja otro', async () => {
  const codigo = await read('app/fondo-meson.tsx');
  assert.match(codigo, /import \{ TicketStubPattern \} from '\.\/talon';/);
  assert.doesNotMatch(codigo, /<pattern|<svg/);
  assert.doesNotMatch(
    codigo,
    /'use client'|useState|useEffect|useSyncExternalStore/,
    'se pinta una vez, sin JavaScript',
  );
});

test('va fijo detrás del área de trabajo, sin puntero, y no se imprime', async () => {
  const hoja = await read('app/fondo-meson.css');
  const base = bloque(hoja, '.fondo-meson');
  assert.match(base, /position: fixed;/);
  assert.match(base, /inset: 0;/);
  assert.match(base, /z-index: -1;/);
  assert.match(base, /pointer-events: none;/);
  assert.match(hoja, /\.app-shell \{\s*isolation: isolate;\s*\}/, 'el z-index -1 queda dentro del armazón');
  assert.match(hoja, /@media print \{\s*\.fondo-meson \{\s*display: none;\s*\}\s*\}/);
  // En oscuro y en claro, tanto por la preferencia del sistema como por el tema elegido.
  assert.match(hoja, /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme='light'\]\) \.fondo-meson \{/);
  assert.match(hoja, /:root\[data-theme='dark'\] \.fondo-meson \{/);
  assert.match(hoja, /@media \(max-width: 750px\)/, 'en el teléfono va más ralo');

  const desk = await read('app/desk.tsx');
  // Only «Saltar al contenido» (hidden until focused) may come before it: the first stop of the Tab key.
  assert.match(
    desk,
    // In the corporate look (marca por empresa) the company's bar takes its place; otherwise the mesón is there.
    /<div className="app-shell"[^>]*>\s*(?:\{\/\*[^]*?\*\/\}\s*<BrandStyle [^>]*\/>\s*)?(?:\{\/\*[^]*?\*\/\}\s*<SkipLink \/>\s*)?(?:\{\/\*[^]*?\*\/\}\s*)+\{corporate \? \(\s*<CompanyBar\s[^>]*\/>\s*\) : \(\s*<CounterBackground \/>\s*\)\}\s*<Sidebar/,
  );
  const layout = await read('app/layout.tsx');
  assert.ok(
    layout.indexOf("import './fondo-meson.css';") > layout.indexOf("import './evolution-theme.css';"),
    'se carga después del tema, que pinta de negro el área de trabajo en oscuro',
  );
});

test('no se mueve: ni animaciones ni transiciones, y el patrón del acceso queda quieto', async () => {
  const hoja = await read('app/fondo-meson.css');
  assert.doesNotMatch(hoja, /@keyframes|transition/);
  const animaciones = [...hoja.matchAll(/animation[\w-]*:\s*([^;]+);/g)].map(([, valor]) => valor.trim());
  assert.deepEqual(animaciones, ['none'], 'la única animación es la que apaga el deslizamiento del patrón');
  assert.match(hoja, /\.fondo-meson \.talon-fondo-lamina \{\s*animation: none;\s*\}/);
});

test('sin colores sueltos: el dorado y las líneas salen de @daybook/design', async () => {
  const hoja = await read('app/fondo-meson.css');
  const sinComentarios = hoja.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(sinComentarios, /#[0-9a-f]{3,8}\b/i, 'sin hexadecimales');
  assert.doesNotMatch(sinComentarios, /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i, 'sin funciones de color');
  // Las máscaras solo leen la transparencia; su «black» no es un color que se vea, como en talon.css.
  const sinMascaras = sinComentarios.replace(/(-webkit-)?mask-image:[^;]+;/g, '');
  assert.doesNotMatch(sinMascaras, /\b(white|black|gray|grey|silver)\b/i, 'sin nombres de color');
  assert.match(sinComentarios, /--talon-oro: var\(--db-brand\);/);
  for (const [, valor] of sinComentarios.matchAll(/color-mix\(([^;]+)\)/g))
    assert.match(valor, /var\(--talon-oro\)[^,]*, transparent/, valor);
});
