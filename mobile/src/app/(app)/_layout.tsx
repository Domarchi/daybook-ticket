import { Stack } from 'expo-router';

import { WorkspaceProvider } from '@/data';
import { useTheme } from '@/theme';

/** Everything behind the sign-in shares one view of the workspace, refreshed while the app is open. */
export default function AppLayout() {
  const { colors } = useTheme();
  return (
    <WorkspaceProvider>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
    </WorkspaceProvider>
  );
}
