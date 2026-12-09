import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fonts, useTheme } from '@/theme';

/** Look of the bottom bar, shared by the client's and the support team's tabs. */
export function useTabOptions() {
  const { colors } = useTheme();
  // The bar grows by the phone's bottom inset so the labels never sit under the system gesture handle.
  const { bottom } = useSafeAreaInsets();
  return {
    headerShown: false,
    tabBarActiveTintColor: colors.text,
    tabBarInactiveTintColor: colors.textMuted,
    tabBarStyle: {
      backgroundColor: colors.surface,
      borderTopColor: colors.borderSubtle,
      height: 60 + bottom,
      paddingTop: 6,
      paddingBottom: bottom,
    },
    tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 12 },
    sceneStyle: { backgroundColor: colors.bg },
  } as const;
}
