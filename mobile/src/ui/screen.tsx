import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { space, useTheme } from '@/theme';

export type ScreenProps = {
  children: ReactNode;
  /** Scrolls when the content is taller than the phone (the default). */
  scroll?: boolean;
  edges?: readonly Edge[];
};

/** Page background, safe areas and the 20 px side gutter every screen shares. */
export function Screen({ children, scroll = true, edges = ['top', 'left', 'right'] }: ScreenProps) {
  const { colors } = useTheme();
  return (
    <SafeAreaView edges={edges} style={[styles.fill, { backgroundColor: colors.bg }]}>
      {scroll ? (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.fill, styles.content]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: space[2], paddingBottom: space[5], gap: space[5] },
});
