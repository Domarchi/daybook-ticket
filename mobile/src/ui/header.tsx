import { useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme';

import { IconButton } from './icon-button';
import { Txt } from './txt';

/** Top bar of an inner screen: back, a short title and an optional action on the right. */
export function Header({ title, mono = false, action }: { title: string; mono?: boolean; action?: ReactNode }) {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <View style={styles.base}>
      <IconButton label="Volver" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
        <ChevronLeft size={24} color={colors.text} />
      </IconButton>
      <Txt variant="heading" weight={mono ? 'mono' : 'semibold'} numberOfLines={1} style={styles.title}>
        {title}
      </Txt>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8 },
  title: { flex: 1 },
});
