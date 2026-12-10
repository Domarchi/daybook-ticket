import {
  Cable,
  HardDrive,
  Keyboard,
  Laptop,
  Monitor,
  Mouse,
  Printer,
  Smartphone,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react-native';
import { createElement } from 'react';
import { StyleSheet, View } from 'react-native';

import { radius, useTheme } from '@/theme';

/** The kind of equipment as the server names it (`EQUIPMENT_KINDS` labels) → its drawing. */
const ICONS: Record<string, LucideIcon> = {
  Computador: Laptop,
  Monitor,
  Teclado: Keyboard,
  Mouse,
  Impresora: Printer,
  Docking: Cable,
  Celular: Smartphone,
};

export function equipmentIcon(category: string): LucideIcon {
  return ICONS[category] ?? HardDrive;
}

/** The drawing of a piece of equipment on a soft brand tile. Decoration: the kind is written next to it. */
export function EquipmentTile({ category, size = 44 }: { category: string; size?: number }) {
  const { colors } = useTheme();
  const glyph: LucideProps = { size: Math.round(size * 0.5), color: colors.brand };
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.tile, { width: size, height: size, backgroundColor: colors.brandSoft }]}
    >
      {createElement(equipmentIcon(category), glyph)}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.card },
});
