import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme';

import { Txt } from './txt';

/** A tracking line, like a parcel's: the steps done are filled, the current one is named in bold. */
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
      <View style={styles.row}>
        {labels.map((label, index) => (
          <Txt
            key={label}
            variant="caption"
            weight={index === current ? 'semibold' : 'regular'}
            color={index === current ? 'text' : 'textMuted'}
            style={styles.label}
          >
            {label}
          </Txt>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { gap: 6 },
  row: { flexDirection: 'row', gap: 6 },
  bar: { flex: 1, height: 6, borderRadius: 3 },
  label: { flex: 1 },
});
