// El mesón de atención: los tiempos del fondo animado del acceso (app/meson.tsx y app/meson.css).
//
// Todo va en milisegundos sobre un mismo reloj, en el que 0 es el momento en que un talón empieza a salir por la
// ranura del dispensador. El movimiento lo hacen las animaciones CSS; aquí queda la línea de tiempo que esas
// animaciones siguen (scripts/ticket-meson.test.ts comprueba que los porcentajes de meson.css salen de estos
// números) y la numeración del visor, que es lo único que cambia desde JavaScript.

/** El dispensador entrega un talón cada 7 s: sale en 1,4 s, queda colgando y a los 4,2 s se corta y cae en 0,8 s. */
export const DISPENSER = { cycle: 7000, out: 1400, cut: 4200, fall: 800 } as const;

/**
 * La ponchadora golpea cada 6 s, 3 s desfasada del dispensador: baja, golpea (el talón de arriba se hunde y aparece
 * el rombo), sube, y el rombo se apaga antes del golpe siguiente.
 */
export const PUNCH = {
  cycle: 6000,
  offset: 3000,
  down: 1200,
  strike: 1450,
  up: 1650,
  raised: 2200,
  fade: 5400,
} as const;

/** El patrón de talones da una vuelta completa cada 40 s. */
export const PATTERN_LAP = 40000;

/**
 * El punto del reloj en que arranca la escena: el talón ya salió y cuelga, y la ponchadora está arriba con el rombo a
 * la vista. Es la misma pose que trae el HTML del servidor y la que queda con «reducir movimiento».
 */
export const START = 1400;

/** El visor parte en el 42 y vuelve a empezar después de 40 talones. */
export const FIRST_NUMBER = 42;
export const LAPS = 40;

const mod = (ms: number, cycle: number) => ((ms % cycle) + cycle) % cycle;

export type DispenserPhase = 'emerging' | 'hanging' | 'falling' | 'empty';

export function dispenserPhase(ms: number): DispenserPhase {
  const r = mod(ms, DISPENSER.cycle);
  if (r < DISPENSER.out) return 'emerging';
  if (r < DISPENSER.cut) return 'hanging';
  if (r < DISPENSER.cut + DISPENSER.fall) return 'falling';
  return 'empty';
}

export type PunchPhase = 'waiting' | 'lowering' | 'striking' | 'lifting' | 'punched' | 'fading';

export function punchPhase(ms: number): PunchPhase {
  const r = mod(ms + PUNCH.offset, PUNCH.cycle);
  if (r < PUNCH.down) return 'waiting';
  if (r < PUNCH.strike) return 'lowering';
  if (r < PUNCH.up) return 'striking';
  if (r < PUNCH.raised) return 'lifting';
  if (r < PUNCH.fade) return 'punched';
  return 'fading';
}

/**
 * Los `animation-delay` de meson.css, para que las animaciones arranquen en `START`. El ciclo CSS del talón empieza
 * en el corte (así `animationiteration` llega justo cuando el visor debe subir); el de la ponchadora, en su reloj
 * desfasado.
 */
export function animationDelays(): { slip: number; punch: number } {
  return {
    slip: -mod(START - DISPENSER.cut, DISPENSER.cycle),
    punch: -mod(START + PUNCH.offset, PUNCH.cycle),
  };
}

/** El número del visor después de `cuts` talones entregados. */
export function displayNumber(cuts: number): number {
  const done = Number.isFinite(cuts) ? Math.max(0, Math.trunc(cuts)) : 0;
  return FIRST_NUMBER + (done % LAPS);
}
