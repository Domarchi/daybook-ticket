import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme';

import { Txt } from './txt';

/** A tracking line, like a parcel's: the steps done are filled. The stage itself is named next to it, in words. */
export function Steps({ labels, current }: { labels: readonly string[]; current: number }) {
  const { colors } = useTheme();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Etapa ${current + 1} de ${labels.length}: ${labels[current] ?? ''}`}
      style={styles.base}
    >
      <View style={styles.row}>
        {labels.map((label, index) => (
          <View
            key={label}
            style={[styles.bar, { backgroundColor: index <= current ? colors.success : colors.surfaceMuted }]}
          />
        ))}
      </View>
      {/* Only the two ends are named: four labels side by side break mid-word once the system text is large. */}
      <View style={styles.ends}>
        <Txt
          variant="caption"
          weight={current === 0 ? 'semibold' : 'regular'}
          color={current === 0 ? 'text' : 'textMuted'}
        >
          {labels[0]}
        </Txt>
        <Txt
          variant="caption"
          weight={current === labels.length - 1 ? 'semibold' : 'regular'}
          color={current === labels.length - 1 ? 'text' : 'textMuted'}
          style={styles.last}
        >
          {labels[labels.length - 1]}
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { gap: 6 },
  row: { flexDirection: 'row', gap: 6 },
  bar: { flex: 1, height: 6, borderRadius: 3 },
  ends: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  last: { flexShrink: 1, textAlign: 'right' },
});
