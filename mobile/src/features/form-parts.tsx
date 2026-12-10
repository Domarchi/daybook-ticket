import { Check, Laptop } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Equipment } from '@/data';
import { radius, space, useTheme } from '@/theme';
import { Txt } from '@/ui';

/** The number and name of a part of a form, so the person sees how much is left. */
export function StepLabel({ step, label }: { step: number; label: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.step} accessible accessibilityRole="header" accessibilityLabel={`Paso ${step}: ${label}`}>
      <View style={[styles.stepNumber, { backgroundColor: colors.action }]}>
        <Txt variant="caption" weight="bold" color="actionText">
          {step}
        </Txt>
      </View>
      <Txt weight="semibold">{label}</Txt>
    </View>
  );
}

/** One of two kinds of request, as a tile with an icon: a radio button the size of a thumb. */
export function KindOption({
  icon,
  title,
  hint,
  selected,
  onPress,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}. ${hint}`}
      onPress={onPress}
      style={[
        styles.kind,
        {
          backgroundColor: selected ? colors.brandSoft : colors.surface,
          borderColor: selected ? colors.action : colors.border,
        },
        selected && styles.selected,
      ]}
    >
      <View style={styles.kindTop}>
        {icon}
        {selected ? <Check size={18} color={colors.text} /> : null}
      </View>
      <Txt variant="meta" weight="semibold">
        {title}
      </Txt>
      <Txt variant="caption" color="textMuted">
        {hint}
      </Txt>
    </Pressable>
  );
}

/** A row in a list where exactly one is chosen (a client, a piece of equipment). */
export function ChoiceRow({
  icon,
  title,
  detail,
  selected,
  onPress,
}: {
  icon?: ReactNode;
  title: string;
  detail?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={detail ? `${title}. ${detail}` : title}
      onPress={onPress}
      style={[
        styles.option,
        { backgroundColor: colors.surface, borderColor: selected ? colors.action : colors.border },
        selected && styles.selected,
      ]}
    >
      {icon ?? <View style={styles.noIcon} />}
      <View style={styles.optionText}>
        <Txt weight="semibold">{title}</Txt>
        {detail ? (
          <Txt variant="meta" color="textMuted">
            {detail}
          </Txt>
        ) : null}
      </View>
      {selected ? <Check size={20} color={colors.success} /> : null}
    </Pressable>
  );
}

/** A piece of the person's equipment, or «not about equipment» (`item` null). */
export function EquipmentOption({
  item,
  selected,
  onPress,
}: {
  item: Equipment | null;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <ChoiceRow
      icon={item ? <Laptop size={20} color={colors.textMuted} /> : undefined}
      title={item ? [item.assetTag, item.category].filter(Boolean).join(' · ') : 'No es sobre un equipo'}
      detail={item ? item.model || item.name : 'Una cuenta, una carpeta o una aplicación'}
      selected={selected}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  stepNumber: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  kind: { flex: 1, minHeight: 104, gap: 4, padding: space[3], borderWidth: 1, borderRadius: radius.card },
  kindTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  selected: { borderWidth: 2 },
  option: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingVertical: space[2],
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  noIcon: { width: 20 },
  optionText: { flex: 1 },
});
