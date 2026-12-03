// El mesón de atención del acceso: la línea de tiempo del dispensador y la ponchadora, la numeración del visor, que
// meson.css siga esos tiempos y que el HTML del servidor traiga la pose quieta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DISPENSER,
  FIRST_NUMBER,
  LAPS,
  PATTERN_LAP,
  PUNCH,
  START,
  animationDelays,
  dispenserPhase,
  displayNumber,
  punchPhase,
} from '../lib/ticket-meson';
import { ticketNumber } from '../lib/ticket-number';
import { ServiceCounterBackdrop } from '../app/meson';

const css = () => readFile(new URL('../app/meson.css', import.meta.url), 'utf8');
const porcentaje = (ms: number, ciclo: number) => `${Number(((ms / ciclo) * 100).toFixed(2))}%`;
const fotogramas = (hoja: string, nombre: string) =>
  hoja.match(new RegExp(`@keyframes ${nombre} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';

test('el dispensador saca el talón en 1,4 s, lo deja colgando y a los 4,2 s lo corta y lo deja caer', () => {
  assert.equal(dispenserPhase(0), 'emerging');
  assert.equal(dispenserPhase(1399), 'emerging');
  assert.equal(dispenserPhase(1400), 'hanging');
  assert.equal(dispenserPhase(4199), 'hanging');
  assert.equal(dispenserPhase(4200), 'falling');
  assert.equal(dispenserPhase(4999), 'falling');
  assert.equal(dispenserPhase(5000), 'empty');
  assert.equal(dispenserPhase(6999), 'empty');
  assert.equal(dispenserPhase(7000), 'emerging', 'un talón cada 7 s');
  assert.equal(dispenserPhase(7000 * 12 + 2000), 'hanging');
});

test('la ponchadora golpea cada 6 s, 3 s desfasada del dispensador', () => {
  // En su propio reloj: espera, baja, golpea, sube, deja el rombo y el rombo se apaga.
  const fase = (r: number) => punchPhase(r - PUNCH.offset);
  assert.equal(fase(0), 'waiting');
  assert.equal(fase(1200), 'lowering');
  assert.equal(fase(1450), 'striking');
  assert.equal(fase(1649), 'striking');
  assert.equal(fase(1650), 'lifting');
  assert.equal(fase(2200), 'punched');
  assert.equal(fase(5399), 'punched');
  assert.equal(fase(5400), 'fading');
  assert.equal(fase(6000), 'waiting');
  // En el reloj común el primer golpe llega a los 4,45 s y después cada 6 s.
  assert.equal(punchPhase(4450), 'striking');
  assert.equal(punchPhase(10450), 'striking');
  assert.equal(punchPhase(0), 'punched');
});

test('la escena arranca en la pose quieta: talón colgando y rombo perforado a la vista', () => {
  assert.equal(dispenserPhase(START), 'hanging');
  assert.equal(punchPhase(START), 'punched');
  const { slip, punch } = animationDelays();
  assert.equal(slip, -4200);
  assert.equal(punch, -4400);
  // El ciclo CSS del talón empieza en el corte: la primera vuelta termina justo cuando se corta el primer talón.
  assert.equal(START + DISPENSER.cycle + slip, DISPENSER.cut);
  assert.equal(dispenserPhase(START + DISPENSER.cycle + slip), 'falling');
});

test('el visor parte en #0042, sube uno por talón y vuelve a empezar después de 40', () => {
  assert.equal(ticketNumber(displayNumber(0)), '#0042');
  assert.equal(displayNumber(1), 43);
  assert.equal(displayNumber(LAPS - 1), FIRST_NUMBER + LAPS - 1);
  assert.equal(displayNumber(LAPS), FIRST_NUMBER);
  assert.equal(displayNumber(LAPS * 3 + 5), 47);
  assert.equal(displayNumber(-3), FIRST_NUMBER, 'nunca baja del primero');
  assert.equal(displayNumber(Number.NaN), FIRST_NUMBER);
});

test('meson.css sigue los tiempos de lib/ticket-meson.ts', async () => {
  const hoja = await css();
  const { slip, punch } = animationDelays();
  const ciclo = (ms: number) => `${ms / 1000}s`;

  assert.match(hoja, new RegExp(`talon-entrega ${ciclo(DISPENSER.cycle)} linear ${ciclo(slip)} infinite`));
  assert.match(hoja, new RegExp(`talon-entrega-luz ${ciclo(DISPENSER.cycle)} linear ${ciclo(slip)} infinite`));
  for (const nombre of ['meson-ponchadora', 'meson-hunde', 'meson-rombo'])
    assert.match(hoja, new RegExp(`${nombre} ${ciclo(PUNCH.cycle)} linear ${ciclo(punch)} infinite`));

  // El talón, contado desde el corte: cae, sale por la ranura y queda colgando.
  const desdeElCorte = (r: number) =>
    porcentaje((r - DISPENSER.cut + DISPENSER.cycle) % DISPENSER.cycle, DISPENSER.cycle);
  const talon = fotogramas(hoja, 'talon-entrega');
  assert.ok(
    talon.includes(`${porcentaje(DISPENSER.fall, DISPENSER.cycle)} { transform: translateY(16px) rotate(10deg)`),
  );
  assert.ok(talon.includes(`${desdeElCorte(0)} { transform: translateY(-40px)`), 'empieza a salir');
  assert.ok(talon.includes(`${desdeElCorte(DISPENSER.out)}, 100% { transform: none; }`), 'queda colgando');
  assert.ok(
    fotogramas(hoja, 'talon-entrega-luz').includes(`${porcentaje(DISPENSER.fall, DISPENSER.cycle)} { opacity: 0;`),
  );

  const p = (ms: number) => porcentaje(ms, PUNCH.cycle);
  const golpe = fotogramas(hoja, 'meson-ponchadora');
  assert.ok(golpe.includes(`0%, ${p(PUNCH.down)} { transform: none;`), 'espera arriba');
  assert.ok(golpe.includes(`${p(PUNCH.strike)}, ${p(PUNCH.up)} { transform: translateY(114px);`), 'striking');
  assert.ok(golpe.includes(`${p(PUNCH.raised)}, 100% { transform: none; }`), 'vuelve arriba');
  const hunde = fotogramas(hoja, 'meson-hunde');
  assert.ok(hunde.includes(`${p(PUNCH.strike)} { transform: translateY(1.5px);`));
  assert.ok(hunde.includes(`${p(PUNCH.up)}, 100% { transform: none; }`));
  const rombo = fotogramas(hoja, 'meson-rombo');
  assert.ok(rombo.includes(`${p(PUNCH.strike)}, ${p(PUNCH.fade)} { opacity: 1; }`));

  const talonCss = await readFile(new URL('../app/talon.css', import.meta.url), 'utf8');
  assert.match(talonCss, new RegExp(`talon-fondo-desliza ${ciclo(PATTERN_LAP)} linear infinite`));
});

test('solo se animan transform y opacity, y nada del fondo recibe el puntero', async () => {
  const hoja = await css();
  const propiedades = [...hoja.matchAll(/@keyframes [\w-]+ \{([\s\S]*?)\n\}/g)].flatMap(([, cuerpo]) =>
    [...cuerpo.matchAll(/([\w-]+):/g)].map(([, propiedad]) => propiedad),
  );
  assert.ok(propiedades.length > 0);
  for (const propiedad of propiedades)
    assert.ok(['transform', 'opacity', 'animation-timing-function'].includes(propiedad), propiedad);
  assert.match(hoja, /\.meson \{[^}]*pointer-events: none;/);
  assert.match(hoja, /\.meson\[data-modo='pausado'\] \* \{ animation-play-state: paused; \}/);
  // Los lados solo desde 1100 px; en el teléfono quedan el foco y el patrón.
  assert.match(hoja, /\.meson-ponche \{\s*display: none;/);
  assert.match(hoja, /@media \(min-width: 1100px\) \{\s*\.meson-dispensador,\s*\.meson-ponche \{ display: block; \}/);
});

test('el HTML del servidor trae la pose quieta, escondida del lector de pantalla', () => {
  const html = renderToStaticMarkup(createElement(ServiceCounterBackdrop));
  assert.match(html, /^<div class="meson" data-modo="quieto" aria-hidden="true">/);
  assert.match(html, />#0042<\/text>/, 'el visor en el primer número');
  assert.match(html, /class="talon-entrega"/);
  assert.match(html, /class="meson-arriba"[\s\S]*class="talon-d-rombo"/, 'el talón de arriba ya perforado');
  assert.equal((html.match(/class="talon-d-rombo"/g) ?? []).length, 1, 'el único rombo es el del talón perforado');
  const svgs = html.match(/<svg[^>]*>/g) ?? [];
  const exteriores = svgs.filter(svg => !/\sx="0"/.test(svg));
  assert.ok(exteriores.length >= 3);
  for (const svg of exteriores) assert.match(svg, /aria-hidden="true"[^>]*focusable="false"/, svg);
  assert.doesNotMatch(html, /<(a|button|input)\b|tabindex/, 'nada que se pueda enfocar');
  assert.doesNotMatch(html, /\sstyle="/, 'sin estilos en línea: la pose quieta sale de la hoja');
});
