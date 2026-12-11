import { colors } from './tokens';

/**
 * The family's fixed brand band, the same graphite and gold as the invitation email header. It does not follow the
 * light or dark setting: it is the one place where the app always looks like Daybook. Values come from the tokens,
 * so `scripts/mobile-tokens.test.ts` keeps them identical to `@daybook/design`.
 */
export const brand = {
  graphite: colors.light.action,
  /** Text and icons on the graphite band. */
  cream: colors.light.actionText,
  /** Secondary text on the graphite band (cream at a lower contrast, still above 4.5:1). */
  creamMuted: colors.dark.textMuted,
  /** Accent on the graphite band: the gold of the mark. */
  gold: colors.dark.brand,
  /** A thin line between the band and the page. */
  rule: colors.light.focus,
} as const;
