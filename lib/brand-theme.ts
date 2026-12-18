/**
 * Marca por empresa: a workspace's own colour, turned into the handful of tokens the interface reads.
 *
 * The person picks any colour; nobody has to know about contrast. From that one colour this derives, for the
 * light and the dark theme, a tone that reads as text on the surfaces (WCAG AA, 4.5:1), a soft background for
 * it, a focus ring and the marker of the dark rail. The values are written as `:root` variables, the same ones
 * @daybook/design defines (`--db-brand` and friends), so every alias the app already has (`--accent`,
 * `--color-accent`…) follows without touching a rule.
 *
 * Pure and dependency-free: the server validates with it, the client previews with it, tests sweep it.
 */

export type Rgb = [number, number, number];

export interface BrandTones {
  /** Text, links and marks on a surface of the theme. */
  brand: string;
  /** A quiet background that `brand` still reads on. */
  soft: string;
  /** Focus ring on the page background. */
  focus: string;
  /** Marker and focus on the dark rail (dark in both themes). */
  rail: string;
}

export interface BrandPalette {
  /** The colour as chosen. */
  color: string;
  /** Text that reads on top of the chosen colour: white or black. */
  onColor: string;
  light: BrandTones;
  dark: BrandTones;
}

const HEX = /^#[0-9a-f]{6}$/;
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** The surfaces the tones must read on (from @daybook/design; `scripts/brand-theme.test.ts` checks them against the package). */
export const BRAND_SURFACES = {
  light: { bg: '#f7f8f9', surface: '#ffffff', muted: '#eef0f1' },
  dark: { bg: '#000000', surface: '#0a0a0a', raised: '#111111', muted: '#222222' },
  rail: { light: '#11120f', dark: '#000000' },
  graphite: '#11120f',
} as const;

/** `#1D4ED8`, `1d4ed8` or ` #1d4ed8 ` → `#1d4ed8`; anything that is not six hex digits → null. */
export function parseBrandColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  const hex = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return HEX.test(hex) ? hex : null;
}

export function toRgb(hex: string): Rgb {
  return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)) as Rgb;
}

export function toHex(color: Rgb): string {
  return `#${color
    .map(channel =>
      Math.max(0, Math.min(255, Math.round(channel)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map(channel => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrast(a: string | Rgb, b: string | Rgb): number {
  const first = luminance(typeof a === 'string' ? toRgb(a) : a),
    second = luminance(typeof b === 'string' ? toRgb(b) : b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  return from.map((channel, index) => channel + (to[index] - channel) * amount) as Rgb;
}

/** Walks `color` towards `target` in small steps until `passes`; the hue is kept as long as possible. */
function towards(color: Rgb, target: Rgb, passes: (candidate: Rgb) => boolean): Rgb {
  for (let step = 0; step <= 100; step += 1) {
    // Rounded as it will be written, so the value that passes is the value that ships.
    const candidate = toRgb(toHex(mix(color, target, step / 100)));
    if (passes(candidate)) return candidate;
  }
  return target;
}

export function brandPalette(input: string): BrandPalette | null {
  const color = parseBrandColor(input);
  if (!color) return null;
  const base = toRgb(color);
  const { light, dark, rail } = BRAND_SURFACES;

  const softLight = mix(base, WHITE, 0.9);
  const brandLight = towards(
    base,
    BLACK,
    candidate =>
      contrast(candidate, softLight) >= 4.5 &&
      contrast(candidate, light.surface) >= 4.5 &&
      contrast(candidate, light.muted) >= 4.5,
  );
  const softDark = mix(base, toRgb(dark.surface), 0.82);
  const brandDark = towards(
    base,
    WHITE,
    candidate =>
      contrast(candidate, softDark) >= 4.5 &&
      contrast(candidate, dark.raised) >= 4.5 &&
      contrast(candidate, dark.muted) >= 4.5,
  );
  const onRail = towards(
    base,
    WHITE,
    candidate => contrast(candidate, rail.light) >= 4.5 && contrast(candidate, rail.dark) >= 4.5,
  );

  return {
    color,
    // White when it reads; otherwise black, which always does (one of the two reaches 4.5:1 on any colour).
    onColor: contrast(base, WHITE) >= 4.5 ? '#ffffff' : '#000000',
    light: { brand: toHex(brandLight), soft: toHex(softLight), focus: toHex(brandLight), rail: toHex(onRail) },
    dark: { brand: toHex(brandDark), soft: toHex(softDark), focus: toHex(brandDark), rail: toHex(brandDark) },
  };
}

function declarations(tones: BrandTones): string {
  return [
    `--db-brand:${tones.brand}`,
    `--db-brand-soft:${tones.soft}`,
    `--db-focus:${tones.focus}`,
    `--db-rail-indicator:${tones.rail}`,
    `--db-rail-focus:${tones.rail}`,
  ].join(';');
}

/**
 * The style sheet that paints a workspace with its colour, or '' when it has none (Daybook's own palette stays).
 * It follows the three cases @daybook/design has (light, dark by choice, dark by system). The dark selectors
 * repeat `:root` to weigh the same as the package's system-dark rule, so this sheet wins by coming later.
 * Only values produced by `toHex` reach the text: there is no path from user input to CSS other than six hex digits.
 */
export function brandStyleSheet(input: string | null | undefined): string {
  const palette = input ? brandPalette(input) : null;
  if (!palette) return '';
  const light = declarations(palette.light),
    dark = declarations(palette.dark);
  // The tones by fixed theme (app/tokens.css): rules written for one theme read these, whatever the page's theme.
  const fixed = [
    `--brand-on-light:${palette.light.brand}`,
    `--brand-soft-on-light:${palette.light.soft}`,
    `--brand-focus-on-light:${palette.light.focus}`,
    `--brand-on-rail:${palette.light.rail}`,
    `--brand-on-dark:${palette.dark.brand}`,
    `--brand-soft-on-dark:${palette.dark.soft}`,
  ].join(';');
  return (
    `:root{${light};${fixed}}` +
    `:root:root[data-theme=dark]{${dark}}` +
    `@media (prefers-color-scheme: dark){:root:root:not([data-theme=light]){${dark}}}`
  );
}

/** What the Marca form tells the person about the colour they picked, in their words. */
export function brandColorNote(input: string): string {
  const palette = brandPalette(input);
  if (!palette) return 'Escribe un color de seis dígitos, por ejemplo #1d4ed8.';
  const adjusted = palette.light.brand !== palette.color;
  if (palette.onColor === '#ffffff')
    return adjusted
      ? 'Sobre este color el texto va en blanco. En textos y enlaces usamos un tono algo más oscuro para que se lea bien.'
      : 'Sobre este color el texto va en blanco y se lee bien.';
  return 'Este color es claro: sobre él el texto va en oscuro, y en textos y enlaces usamos un tono más oscuro para que se lea bien.';
}
