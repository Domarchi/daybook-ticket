import { useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { space, useTheme } from '@/theme';

export type ScreenProps = {
  children: ReactNode;
  /** Scrolls when the content is taller than the phone (the default). */
  scroll?: boolean;
  edges?: readonly Edge[];
  /** Pull-to-refresh: the screen shows the spinner while the promise is pending. */
  onRefresh?: () => Promise<void>;
  /** Fixed above the scrolling content (a header) or below it (a composer, a main button). */
  top?: ReactNode;
  bottom?: ReactNode;
};

/** Page background, safe areas and the 20 px side gutter every screen shares. */
export function Screen({
  children,
  scroll = true,
  edges = ['top', 'left', 'right'],
  onRefresh,
  top,
  bottom,
}: ScreenProps) {
  const { colors } = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = onRefresh
    ? () => {
        setRefreshing(true);
        void onRefresh().finally(() => setRefreshing(false));
      }
    : undefined;
  return (
    <SafeAreaView edges={edges} style={[styles.fill, { backgroundColor: colors.bg }]}>
      {top}
      {scroll ? (
        <ScrollView
          style={styles.fill}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            refresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.text} /> : undefined
          }
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.fill, styles.content]}>{children}</View>
      )}
      {bottom}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: space[2], paddingBottom: space[5], gap: space[5] },
});
