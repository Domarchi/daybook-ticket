import { CircleAlert, Info } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { radius, space, useTheme } from '@/theme';

import { Txt } from './txt';

/** A message about what just happened. Errors are announced to screen readers as soon as they appear. */
export function Notice({ text, tone = 'danger' }: { text: string; tone?: 'danger' | 'info' }) {
  const { colors } = useTheme();
  const danger = tone === 'danger';
  const Icon = danger ? CircleAlert : Info;
  return (
    <View
      accessibilityRole={danger ? 'alert' : undefined}
      accessibilityLiveRegion={danger ? 'assertive' : 'polite'}
      style={[styles.base, { backgroundColor: danger ? colors.dangerSoft : colors.brandSoft }]}
    >
      <Icon size={20} color={danger ? colors.danger : colors.brand} />
      <Txt color={danger ? 'danger' : 'textSoft'} style={styles.text}>
        {text}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3], padding: space[4], borderRadius: radius.card },
  text: { flex: 1 },
});
