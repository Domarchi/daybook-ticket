import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { brand, useTheme } from '@/theme';

import { Txt } from './txt';

/**
 * The Daybook symbol, drawn from `@daybook/design` (src/marca): ink on light, bone on dark. `onDark` forces the bone
 * version, for the graphite brand band that looks the same in both themes.
 */
export function BrandMark({ size = 40, onDark = false }: { size?: number; onDark?: boolean }) {
  const { scheme } = useTheme();
  const dark = onDark || scheme === 'dark';
  const ink = dark ? ['#F9F7F0', '#E5E0D4', '#B9B4AA'] : ['#11120F', '#2B2D28', '#5C5E57'];
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      accessibilityRole="image"
      accessibilityLabel="Daybook"
    >
      <Defs>
        <LinearGradient id="gold" x1="39" y1="33" x2="59" y2="63" gradientUnits="userSpaceOnUse">
          <Stop stopColor="#F6D16F" />
          <Stop offset="0.5" stopColor="#D99B27" />
          <Stop offset="1" stopColor="#9D6514" />
        </LinearGradient>
        <LinearGradient id="ink" x1="21" y1="13" x2="80" y2="84" gradientUnits="userSpaceOnUse">
          <Stop stopColor={ink[0]} />
          <Stop offset="0.58" stopColor={ink[1]} />
          <Stop offset="1" stopColor={ink[2]} />
        </LinearGradient>
      </Defs>
      <Path d="M20 18H47C66.8 18 81 30.1 81 48C81 65.9 66.8 78 47 78H20V18Z" fill="url(#ink)" />
      <Path
        d="M20 27H43.5C51.5 27 57.2 30.7 60.9 36.7L63.4 40.7C66 44.8 69.7 46.9 74.7 46.9H81V52.1H74.7C69.7 52.1 66 54.2 63.4 58.3L60.9 62.3C57.2 68.3 51.5 72 43.5 72H20V62.6H42C47.2 62.6 50.2 60.1 52.5 56.5L56.1 50.7C56.8 49.6 56.8 48.4 56.1 47.3L52.5 41.5C50.2 37.9 47.2 35.4 42 35.4H20V27Z"
        fill={dark ? '#050609' : '#F3EFE4'}
      />
      <Path d="M20 42.7H41.8C47.8 42.7 52.3 45.1 55.6 49.1C52.3 53.1 47.8 55.5 41.8 55.5H20V42.7Z" fill="url(#ink)" />
      <Path d="M45.9 49L52.5 37.2L59.1 49L52.5 60.8L45.9 49Z" fill="url(#gold)" />
      <Path d="M15 48.1H34.7C38.2 48.1 41.1 48.6 43.4 49.5H15V48.1Z" fill="url(#ink)" />
      <Path d="M10 52.2H44.7C47.2 52.2 49.3 51.8 51.2 51.1C48.4 53.7 44.9 55 40.5 55H10V52.2Z" fill="url(#ink)" />
      <Path d="M16.5 62.6H48.2C44.5 65.4 40 66.9 34.6 66.9H12.3L16.5 62.6Z" fill="url(#ink)" />
      <Path d="M20 69.8H43.3C38.8 72 33.6 73.1 27.7 73.1H10.8L20 69.8Z" fill="url(#ink)" />
    </Svg>
  );
}

/** Symbol + DAYBOOK + TICKET, the family lockup. The words are text, so they scale and are read as one name. */
export function BrandLockup({ markSize = 40, onDark = false }: { markSize?: number; onDark?: boolean }) {
  return (
    <View style={styles.lockup} accessible accessibilityRole="header" accessibilityLabel="Daybook Ticket">
      <BrandMark size={markSize} onDark={onDark} />
      <View style={styles.type} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Txt weight="bold" style={[styles.name, onDark && { color: brand.cream }]}>
          DAYBOOK
        </Txt>
        <Txt weight="semibold" color="brand" style={[styles.product, onDark && { color: brand.gold }]}>
          TICKET
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  lockup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  type: { gap: 5 },
  name: { fontSize: 14, lineHeight: 16, letterSpacing: 3.4 },
  product: { fontSize: 11, lineHeight: 13, letterSpacing: 1.8 },
});
