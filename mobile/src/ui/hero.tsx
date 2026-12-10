import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { brand, radius, space, useTheme } from '@/theme';

import { Txt } from './txt';

/**
 * The graphite brand band at the top of a home screen, with the gold rule of the family. Same colours in light and
 * dark: on a black page it is told apart by its border.
 */
export function Hero({ children }: { children: ReactNode }) {
  const { scheme, colors } = useTheme();
  return (
    <View
      style={[
        styles.hero,
        { backgroundColor: brand.graphite, borderColor: scheme === 'dark' ? colors.border : brand.graphite },
      ]}
    >
      <View style={styles.body}>{children}</View>
      <View style={[styles.rule, { backgroundColor: brand.gold }]} />
    </View>
  );
}

/** A number and what it counts, on the brand band. Read as one phrase («2 tickets en curso»). */
export function Stat({ value, label, accent = false }: { value: number; label: string; accent?: boolean }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${value} ${label}`}>
      <Txt variant="title" weight="bold" style={{ color: accent ? brand.gold : brand.cream }}>
        {value}
      </Txt>
      <Txt variant="caption" style={{ color: brand.creamMuted }} numberOfLines={2}>
        {label}
      </Txt>
    </View>
  );
}

/** The main action on the brand band: gold, so it is the first thing the eye finds. */
export function HeroButton({ label, icon, onPress }: { label: string; icon?: ReactNode; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: brand.gold }, pressed && styles.pressed]}
    >
      {icon}
      <Txt weight="semibold" style={{ color: brand.graphite }} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** A shortcut tile: an icon on a soft brand circle and what it starts, in a few words. */
export function Shortcut({
  label,
  hint,
  icon,
  onPress,
}: {
  label: string;
  hint: string;
  icon: ReactNode;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${hint}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.shortcut,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
      ]}
    >
      <View style={[styles.icon, { backgroundColor: colors.brandSoft }]}>{icon}</View>
      <Txt variant="meta" weight="semibold" numberOfLines={2}>
        {label}
      </Txt>
      <Txt variant="caption" color="textMuted" numberOfLines={2}>
        {hint}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.card + 4, borderWidth: 1, overflow: 'hidden' },
  body: { padding: space[5], gap: space[4] },
  rule: { height: 4 },
  stat: { flex: 1, gap: 2 },
  button: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[2],
    paddingHorizontal: space[4],
    borderRadius: radius.control,
  },
  pressed: { opacity: 0.85 },
  shortcut: { flex: 1, minHeight: 112, gap: 6, padding: space[3], borderRadius: radius.card, borderWidth: 1 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
});
