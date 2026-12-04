import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, type PressableProps } from 'react-native';

import { radius, space, useTheme } from '@/theme';

import { Txt } from './txt';

export type ButtonProps = Omit<PressableProps, 'children' | 'style'> & {
  label: string;
  variant?: 'primary' | 'secondary' | 'danger';
  /** Shows a spinner, keeps the label for screen readers and ignores presses. */
  busy?: boolean;
  icon?: ReactNode;
};

export function Button({ label, variant = 'primary', busy = false, disabled, icon, ...rest }: ButtonProps) {
  const { colors } = useTheme();
  const inactive = disabled || busy;
  const fill = variant === 'primary' ? colors.action : variant === 'danger' ? colors.dangerAction : colors.surface;
  const ink = variant === 'primary' ? 'actionText' : variant === 'danger' ? 'dangerActionText' : ('text' as const);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      {...rest}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: fill, borderColor: variant === 'secondary' ? colors.border : fill },
        pressed && styles.pressed,
        inactive && styles.inactive,
      ]}
    >
      {busy ? <ActivityIndicator color={colors[ink]} /> : icon}
      <Txt variant="body" weight="semibold" color={ink} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.control,
    borderWidth: 1,
  },
  pressed: { opacity: 0.85 },
  inactive: { opacity: 0.5 },
});
