import { StyleSheet, View } from 'react-native';

import { radius, space, useTheme } from '@/theme';

import { Txt } from './txt';

/**
 * Horizontal bars, one measure and one colour (the family's gold), as on the web's «Distribución por departamento».
 * Each row is read as a phrase («Soporte técnico: 12»); the bar is decoration.
 */
export function Bars({
  rows,
  empty = 'Sin datos en este período.',
}: {
  rows: { label: string; count: number }[];
  empty?: string;
}) {
  const { colors } = useTheme();
  const max = Math.max(0, ...rows.map(row => row.count));
  if (!rows.length || max === 0)
    return (
      <Txt variant="meta" color="textMuted">
        {empty}
      </Txt>
    );
  return (
    <View style={styles.list}>
      {rows.map(row => (
        <View key={row.label} style={styles.row} accessible accessibilityLabel={`${row.label}: ${row.count}`}>
          <View style={styles.head}>
            <Txt variant="meta" style={styles.label} numberOfLines={2}>
              {row.label}
            </Txt>
            <Txt variant="meta" weight="semibold">
              {row.count}
            </Txt>
          </View>
          <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
            <View style={[styles.fill, { width: `${(row.count / max) * 100}%`, backgroundColor: colors.focus }]} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** A big figure with what it measures, for the cards of a summary. */
export function Figure({ value, label, tone }: { value: string; label: string; tone?: 'danger' | 'success' }) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.figure, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderSubtle }]}
      accessible
      accessibilityLabel={`${value} ${label}`}
    >
      <Txt variant="title" weight="bold" color={tone ?? 'text'}>
        {value}
      </Txt>
      <Txt variant="caption" color="textMuted" numberOfLines={2}>
        {label}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[3] },
  row: { gap: 6 },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: space[2] },
  label: { flex: 1 },
  track: { height: 8, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: 8, borderRadius: radius.pill },
  figure: { flex: 1, minWidth: 100, gap: 2, padding: space[3], borderWidth: 1, borderRadius: radius.card },
});
