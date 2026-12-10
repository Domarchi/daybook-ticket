import { StyleSheet, View } from 'react-native';

import { radius, space, useTheme, type ColorName } from '@/theme';

import { Txt } from './txt';

export type BadgeTone = 'info' | 'warning' | 'success' | 'danger' | 'neutral';

export const TONES: Record<BadgeTone, { ink: ColorName; fill: ColorName }> = {
  info: { ink: 'info', fill: 'infoSoft' },
  warning: { ink: 'warning', fill: 'warningSoft' },
  success: { ink: 'success', fill: 'successSoft' },
  danger: { ink: 'danger', fill: 'dangerSoft' },
  neutral: { ink: 'textSoft', fill: 'surfaceMuted' },
};

/** A state in words plus a dot: the tone is never the only signal. */
export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const { colors } = useTheme();
  const { ink, fill } = TONES[tone];
  return (
    <View style={[styles.base, { backgroundColor: colors[fill] }]}>
      <View style={[styles.dot, { backgroundColor: colors[ink] }]} />
      <Txt variant="caption" weight="semibold" color={ink} numberOfLines={1}>
        {label}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 24,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: space[2],
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
