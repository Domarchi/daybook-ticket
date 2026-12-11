import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { radius, space, useTheme } from '@/theme';

import { Txt } from './txt';

/**
 * The title of a main screen (a tab): the name of the place, a short line of what is in it, and the family's short
 * gold rule under it. An optional action sits on the right.
 */
export function PageTitle({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={styles.base}>
      <View style={styles.text}>
        <Txt variant="title" weight="bold" accessibilityRole="header">
          {title}
        </Txt>
        {subtitle ? (
          <Txt variant="meta" color="textMuted">
            {subtitle}
          </Txt>
        ) : null}
        <View style={[styles.rule, { backgroundColor: colors.focus }]} />
      </View>
      {action}
    </View>
  );
}

/** A small uppercase label over a group on a screen, with an optional count. */
export function SectionLabel({ label, count }: { label: string; count?: number }) {
  const { colors } = useTheme();
  return (
    <View
      style={styles.section}
      accessible
      accessibilityRole="header"
      accessibilityLabel={count ? `${label}, ${count}` : label}
    >
      <Txt variant="caption" weight="semibold" color="textMuted" style={styles.caps}>
        {label}
      </Txt>
      {count ? (
        <View style={[styles.count, { backgroundColor: colors.surfaceMuted }]}>
          <Txt variant="caption" weight="semibold" color="textSoft">
            {count}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3], paddingTop: space[2] },
  text: { flex: 1, gap: 2 },
  rule: { width: 28, height: 3, borderRadius: 2, marginTop: space[2] },
  section: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  caps: { textTransform: 'uppercase', letterSpacing: 0.8 },
  count: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
