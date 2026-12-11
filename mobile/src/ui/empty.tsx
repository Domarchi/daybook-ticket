import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { radius, space, useTheme } from '@/theme';

import { Txt } from './txt';

/**
 * What a list says when it has nothing: what that means and, when there is one, the next step. The icon sits on the
 * soft brand circle; pass it in the brand colour.
 */
export function Empty({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.base}>
      <View style={[styles.icon, { backgroundColor: colors.brandSoft }]}>{icon}</View>
      <Txt weight="semibold" style={styles.center}>
        {title}
      </Txt>
      {text ? (
        <Txt variant="meta" color="textMuted" style={styles.center}>
          {text}
        </Txt>
      ) : null}
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', gap: space[2], paddingVertical: space[6], paddingHorizontal: space[5] },
  icon: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    marginBottom: space[1],
  },
  center: { textAlign: 'center' },
});
