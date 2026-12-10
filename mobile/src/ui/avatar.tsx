import { StyleSheet, View } from 'react-native';

import { brand, fonts, useTheme } from '@/theme';

import { Txt } from './txt';

/** «Rosa Fuentes» → «RF»; a single word gives its first letter. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  const first = words[0][0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1][0] ?? '') : '';
  return (first + last).toUpperCase();
}

/**
 * A person's initials in a circle. It is decoration: the name is always written next to it, so screen readers skip
 * it. `onDark` is the gold version for the graphite brand band.
 */
export function Avatar({ name, size = 32, onDark = false }: { name: string; size?: number; onDark?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[
        styles.base,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: onDark ? brand.gold : colors.brandSoft,
        },
      ]}
    >
      <Txt
        allowFontScaling={false}
        style={{
          fontFamily: fonts.semibold,
          fontSize: Math.round(size * 0.38),
          lineHeight: Math.round(size * 0.5),
          color: onDark ? brand.graphite : colors.brand,
        }}
      >
        {initials(name)}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
});
