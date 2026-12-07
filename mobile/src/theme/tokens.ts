/**
 * Daybook family tokens for the mobile app. Colour values are copied from `@daybook/design` (src/tokens.json) and
 * must stay identical: `scripts/mobile-tokens.test.ts` at the repository root fails when one drifts.
 * Names are the design tokens in camelCase (`surface-muted` → `surfaceMuted`).
 */
export const colors = {
  light: {
    bg: '#f7f8f9',
    surface: '#ffffff',
    surfaceRaised: '#ffffff',
    surfaceSubtle: '#f7f8f9',
    surfaceMuted: '#eef0f1',
    surfaceHover: '#e9ebec',
    text: '#11120f',
    textSoft: '#34352d',
    textMuted: '#69675f',
    border: '#d9dbdc',
    borderSubtle: '#e9ebec',
    borderStrong: '#8c8f88',
    action: '#11120f',
    actionHover: '#292a25',
    actionText: '#f3efe4',
    focus: '#a46d09',
    brand: '#805a0e',
    brandSoft: '#faf3e3',
    success: '#187a55',
    successSoft: '#e6f3ea',
    warning: '#8a6608',
    warningSoft: '#f7efd6',
    danger: '#b3261e',
    dangerSoft: '#f9e9e6',
    info: '#315ca8',
    infoSoft: '#e7edf7',
    dangerAction: '#b3261e',
    dangerActionText: '#ffffff',
    skeleton: '#eceeef',
    skeletonShine: '#f7f8f9',
  },
  dark: {
    bg: '#000000',
    surface: '#0a0a0a',
    surfaceRaised: '#111111',
    surfaceSubtle: '#171717',
    surfaceMuted: '#222222',
    surfaceHover: '#222222',
    text: '#ededed',
    textSoft: '#c7c7c7',
    textMuted: '#a1a1a1',
    border: '#303030',
    borderSubtle: '#303030',
    borderStrong: '#6b6b6b',
    action: '#ededed',
    actionHover: '#ffffff',
    actionText: '#000000',
    focus: '#edc879',
    brand: '#edc879',
    brandSoft: '#292315',
    success: '#5bc99a',
    successSoft: '#153c29',
    warning: '#e6c363',
    warningSoft: '#332812',
    danger: '#ee7b83',
    dangerSoft: '#361d1b',
    info: '#96b8ff',
    infoSoft: '#1c2c49',
    dangerAction: '#c93a33',
    dangerActionText: '#ffffff',
    skeleton: '#171717',
    skeletonShine: '#222222',
  },
} as const;

export type Scheme = keyof typeof colors;
export type ColorName = keyof typeof colors.light;
export type Palette = Record<ColorName, string>;

/** `space-1` … `space-8` of the design scale, in density-independent pixels. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32, 7: 48, 8: 64 } as const;

export const radius = { small: 4, control: 8, card: 12, pill: 999 } as const;

/** Smallest side of anything a finger taps. Android asks for 48; the web's 44 is the floor on iPhone. */
export const touchTarget = 48;

/**
 * Type ramp. Sizes follow the design scale except the body, which is 15 on a phone (14 on the web) so long ticket
 * text stays readable at arm's length. Every size scales with the system font setting.
 */
export const type = {
  caption: { fontSize: 12, lineHeight: 16 },
  meta: { fontSize: 13, lineHeight: 18 },
  body: { fontSize: 15, lineHeight: 22 },
  emphasis: { fontSize: 16, lineHeight: 22 },
  heading: { fontSize: 18, lineHeight: 24 },
  title: { fontSize: 22, lineHeight: 28 },
  display: { fontSize: 28, lineHeight: 34 },
} as const;
export type TypeName = keyof typeof type;

/** Font families as registered in the root layout (Geist, the family typeface). */
export const fonts = {
  regular: 'Geist_400Regular',
  medium: 'Geist_500Medium',
  semibold: 'Geist_600SemiBold',
  bold: 'Geist_700Bold',
  mono: 'GeistMono_500Medium',
} as const;
export type FontName = keyof typeof fonts;
