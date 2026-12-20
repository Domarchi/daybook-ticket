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

import type { BrandLogo, BrandSettings } from './types';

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

export type BrandLook = Pick<BrandSettings, 'style' | 'bar'>;

/** The colour a corporate workspace gets until it picks its own: a sober slate, not Daybook's gold. */
export const CORPORATE_NEUTRAL = '#25324b';
/** Text on the company bar when it is filled with the colour, in the dark theme. */
const BAR_TEXT_DARK = '#f3f4f6';

/** Stored settings → a complete brand: older rows only have `color`, and anything unknown falls back to Daybook. */
export function normalizeBrand(value: unknown): BrandSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    color: parseBrandColor(raw.color),
    style: raw.style === 'corporate' ? 'corporate' : 'daybook',
    bar: raw.bar === 'brand' ? 'brand' : 'neutral',
    credit: raw.credit === true,
    logo: normalizeLogo(raw.logo),
    showName: raw.showName !== false,
    login: raw.login === true,
  };
}

function normalizeLogo(value: unknown): BrandLogo | null {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const side = (size: unknown): size is number => Number.isInteger(size) && (size as number) > 0;
  return typeof raw.hash === 'string' && /^[0-9a-f]{64}$/.test(raw.hash) && side(raw.width) && side(raw.height)
    ? { hash: raw.hash, width: raw.width, height: raw.height }
    : null;
}

/**
 * The corporate look, as tokens: the menu takes the page's own surfaces (light in the light theme) instead of the
 * always-dark rail, shapes are straighter, the typeface is the neutral one and the main button carries the colour.
 * Written in the three theme blocks because @daybook/design redefines the rail in each of them.
 */
const CORPORATE_SHARED = [
  '--db-rail-bg:var(--db-surface)',
  '--db-rail-text:var(--db-text)',
  '--db-rail-text-muted:var(--db-text-muted)',
  '--db-rail-link:var(--db-text-soft)',
  '--db-rail-border:var(--db-border)',
  '--db-rail-hover:var(--db-surface-muted)',
  '--db-rail-active:var(--db-brand-soft)',
  '--db-rail-indicator:var(--db-brand)',
  '--db-rail-focus:var(--db-focus)',
  '--brand-on-rail:var(--db-brand)',
  '--db-radius-control:4px',
  '--db-radius-card:6px',
  '--db-radius-overlay:6px',
  '--db-badge-radius:3px',
  // Logos are drawn for a white background: the plate behind one is white in every theme and on every bar.
  '--company-logo-plate:#ffffff',
  '--db-font-sans:var(--font-corporate,system-ui),system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
].join(';');

function corporateDeclarations(palette: BrandPalette, theme: 'light' | 'dark', bar: BrandSettings['bar']): string {
  const base = toRgb(palette.color);
  // The main button: the colour itself in light; in dark, the tone that already reads on dark surfaces, with black on it.
  const action = theme === 'light' ? palette.color : palette.dark.brand,
    actionText = theme === 'light' ? palette.onColor : '#000000',
    // Hover moves away from the text colour, so the label only gains contrast.
    actionHover = toHex(mix(toRgb(action), actionText === '#ffffff' ? BLACK : WHITE, 0.14));
  // Filled with the colour: as chosen in light; in dark a deep shade of it (recognisable, never a bright slab
  // on a dark page). The mark swaps the two, so it always stands out from the bar.
  const filledBg =
      theme === 'light'
        ? palette.color
        : toHex(towards(mix(base, BLACK, 0.45), BLACK, candidate => contrast(candidate, BAR_TEXT_DARK) >= 7)),
    filledText = theme === 'light' ? palette.onColor : BAR_TEXT_DARK,
    filled = { bg: filledBg, text: filledText, markBg: filledText, markText: filledBg };
  const barTokens =
    bar === 'brand'
      ? [
          `--company-bar-bg:${filled.bg}`,
          `--company-bar-text:${filled.text}`,
          `--company-bar-border:${filled.bg}`,
          `--company-mark-bg:${filled.markBg}`,
          `--company-mark-text:${filled.markText}`,
        ]
      : [
          '--company-bar-bg:var(--db-surface)',
          '--company-bar-text:var(--db-text)',
          '--company-bar-border:var(--db-border)',
          `--company-mark-bg:${action}`,
          `--company-mark-text:${actionText}`,
        ];
  return [
    CORPORATE_SHARED,
    `--db-action:${action}`,
    `--db-action-hover:${actionHover}`,
    `--db-action-text:${actionText}`,
    ...barTokens,
  ].join(';');
}

/**
 * The style sheet that paints a workspace with its brand, or '' when it has none (Daybook's own palette stays).
 * It follows the three cases @daybook/design has (light, dark by choice, dark by system). The dark selectors
 * repeat `:root` to weigh the same as the package's system-dark rule, so this sheet wins by coming later.
 * Only values produced by `toHex` and fixed text written in this file reach the sheet: there is no path from
 * user input to CSS other than six hex digits.
 */
export function brandStyleSheet(input: string | null | undefined, look?: Partial<BrandLook>): string {
  const corporate = look?.style === 'corporate';
  const palette = (input ? brandPalette(input) : null) ?? (corporate ? brandPalette(CORPORATE_NEUTRAL) : null);
  if (!palette) return '';
  const bar = look?.bar === 'brand' ? 'brand' : 'neutral';
  const light = declarations(palette.light),
    dark = declarations(palette.dark) + (corporate ? `;${corporateDeclarations(palette, 'dark', bar)}` : '');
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
    // Corporate tokens go last: there the menu's marker follows the theme's own tone, not the dark rail's.
    `:root{${light};${fixed}${corporate ? `;${corporateDeclarations(palette, 'light', bar)}` : ''}}` +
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
