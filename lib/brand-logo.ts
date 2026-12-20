/**
 * Marca por empresa: the company's logo.
 *
 * The browser turns whatever the administrator picks (PNG, JPG, WebP, SVG) into a small PNG on a canvas, so the
 * server only ever stores and serves a PNG it has checked: signature, header, size and dimensions. Nothing the
 * person uploaded is served as they sent it. From the same pixels the browser reads the logo's main colour and
 * suggests the brand; the person decides whether to apply it.
 *
 * Pure and dependency-free: the server validates with it, the form suggests with it, tests sweep it.
 */
import { contrast, CORPORATE_NEUTRAL, toHex, type Rgb } from './brand-theme';
import type { BrandSettings } from './types';

/** What a logo may weigh and measure once the browser has prepared it. */
export const LOGO_LIMITS = {
  /** Decoded bytes. */
  maxBytes: 200_000,
  /** The browser scales the picture to fit this box (twice the size it is shown at, for sharp screens). */
  maxWidth: 640,
  maxHeight: 160,
  minSide: 16,
  /** The file the person picks, before it is prepared. */
  maxSourceBytes: 5_000_000,
} as const;
/** Characters of the base64 text of the largest logo, and of the request that carries it. */
export const LOGO_MAX_BASE64 = Math.ceil(LOGO_LIMITS.maxBytes / 3) * 4;
export const LOGO_SOURCE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_END = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

export interface LogoFacts {
  bytes: number;
  width: number;
  height: number;
}

/** Why a logo was refused, in the person's words. */
export class LogoError extends Error {}

function decodeBase64(text: string): Uint8Array {
  if (text.length === 0 || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text))
    throw new LogoError('El logo no llegó completo. Vuelve a elegir el archivo.');
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Checks that `base64` is a PNG within the limits and says its size. It reads the signature, the IHDR chunk
 * (which must come first) and the IEND trailer; it does not decode the picture.
 */
export function inspectLogo(base64: unknown): LogoFacts {
  if (typeof base64 !== 'string' || base64.length > LOGO_MAX_BASE64)
    throw new LogoError('El logo es demasiado grande. Usa una imagen más pequeña.');
  const bytes = decodeBase64(base64);
  if (bytes.length > LOGO_LIMITS.maxBytes)
    throw new LogoError('El logo es demasiado grande. Usa una imagen más pequeña.');
  const startsWith = (offset: number, expected: readonly number[]) =>
    expected.every((value, index) => bytes[offset + index] === value);
  if (
    bytes.length < 57 ||
    !startsWith(0, PNG_SIGNATURE) ||
    // IHDR: length 13, then the four letters.
    !startsWith(8, [0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]) ||
    !startsWith(bytes.length - PNG_END.length, PNG_END)
  )
    throw new LogoError('El logo no se pudo leer. Prueba con otro archivo PNG, JPG o SVG.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16),
    height = view.getUint32(20);
  if (
    width < LOGO_LIMITS.minSide ||
    height < LOGO_LIMITS.minSide ||
    width > LOGO_LIMITS.maxWidth ||
    height > LOGO_LIMITS.maxHeight
  )
    throw new LogoError('El logo tiene un tamaño que no podemos usar. Prueba con otra imagen.');
  return { bytes: bytes.length, width, height };
}

/** The box a picture of `width`×`height` is drawn into: scaled down to fit the limits, never up. */
export function logoCanvasSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, LOGO_LIMITS.maxWidth / width, LOGO_LIMITS.maxHeight / height);
  return {
    width: Math.max(LOGO_LIMITS.minSide, Math.round(width * scale)),
    height: Math.max(LOGO_LIMITS.minSide, Math.round(height * scale)),
  };
}

export interface LogoSuggestion {
  /** The logo's main colour; the neutral slate when it has none (black, white or grey logos). */
  color: string;
  /** Up to three colours found, the main one first; empty for a logo without colour. */
  colors: string[];
  /** The bar filled with the colour when white text reads on it; otherwise white. */
  bar: BrandSettings['bar'];
  /** A wide logo already says the name; a square one is a symbol and keeps the name next to it. */
  showName: boolean;
}

const HUE_BINS = 24;

/**
 * Reads the main colours of a logo from its pixels (RGBA, as a canvas gives them). Transparent, near-white,
 * near-black and grey pixels do not count; the rest vote by hue, weighted by how vivid they are, and
 * neighbouring hues add up so a gradient counts as one colour.
 */
export function suggestBrandFromPixels(pixels: ArrayLike<number>, width: number, height: number): LogoSuggestion {
  const bins = Array.from({ length: HUE_BINS }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    if (pixels[index + 3] < 128) continue;
    const r = pixels[index],
      g = pixels[index + 1],
      b = pixels[index + 2],
      max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      lightness = (max + min) / 510,
      delta = max - min;
    const saturation = delta === 0 ? 0 : delta / 255 / (1 - Math.abs(2 * lightness - 1) + 0.0001);
    if (lightness > 0.93 || lightness < 0.07 || saturation < 0.22) continue;
    let hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    hue = (hue * 60 + 360) % 360;
    const bin = bins[Math.floor((hue / 360) * HUE_BINS) % HUE_BINS],
      weight = saturation * (1 - Math.abs(2 * lightness - 1)) + 0.15;
    bin.weight += weight;
    bin.r += r * weight;
    bin.g += g * weight;
    bin.b += b * weight;
  }
  const merged = bins
    .map((bin, index) => {
      const before = bins[(index + HUE_BINS - 1) % HUE_BINS],
        after = bins[(index + 1) % HUE_BINS],
        weight = before.weight + bin.weight + after.weight;
      return {
        index,
        own: bin.weight,
        weight,
        color: weight
          ? ([
              (before.r + bin.r + after.r) / weight,
              (before.g + bin.g + after.g) / weight,
              (before.b + bin.b + after.b) / weight,
            ] as Rgb)
          : null,
      };
    })
    .filter(bin => bin.own > 0 && bin.color)
    .sort((first, second) => second.weight - first.weight);
  const picked: typeof merged = [];
  for (const bin of merged) {
    if (picked.length >= 3 || (picked.length > 0 && bin.weight < picked[0].weight * 0.1)) break;
    const apart = picked.every(other => {
      const distance = Math.abs(other.index - bin.index);
      return Math.min(distance, HUE_BINS - distance) >= 3;
    });
    if (apart) picked.push(bin);
  }
  const colors = picked.map(bin => toHex(bin.color!));
  const color = colors[0] ?? CORPORATE_NEUTRAL;
  return {
    color,
    colors,
    bar: colors.length > 0 && contrast(color, '#ffffff') >= 4.5 ? 'brand' : 'neutral',
    showName: width / Math.max(1, height) < 1.7,
  };
}
