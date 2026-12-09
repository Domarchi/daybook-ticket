import { StyleSheet, View, type ViewProps } from 'react-native';

import { radius, useTheme } from '@/theme';

export function Card({ style, ...rest }: ViewProps) {
  const { colors } = useTheme();
  return (
    <View
      {...rest}
      style={[styles.base, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderSubtle }, style]}
    />
  );
}

const styles = StyleSheet.create({
  base: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
});
