import { Pressable, StyleSheet } from 'react-native';

import { radius, touchTarget, useTheme } from '@/theme';

import { Txt } from './txt';

/** One choice among a few (a filter, a kind). The chosen one is filled and announced as selected. */
export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: selected ? colors.action : colors.surface,
          borderColor: selected ? colors.action : colors.border,
        },
        pressed && styles.pressed,
      ]}
    >
      <Txt variant="meta" weight={selected ? 'semibold' : 'medium'} color={selected ? 'actionText' : 'textSoft'}>
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  pressed: { opacity: 0.8 },
});
