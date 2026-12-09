import type { ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { useTheme } from '@/theme';
import { Button, Notice, Screen } from '@/ui';

import type { WorkspaceData } from './schemas';
import { useWorkspace } from './workspace';

/** Shows a screen once the workspace has loaded; before that, a spinner or the reason it could not load. */
export function WorkspaceGate({ children }: { children: (data: WorkspaceData) => ReactNode }) {
  const { data, error, refresh } = useWorkspace();
  const { colors } = useTheme();
  if (data) return <>{children(data)}</>;
  return (
    <Screen>
      {error ? (
        <>
          <Notice text={error} />
          <Button label="Reintentar" onPress={() => void refresh()} />
        </>
      ) : (
        <View
          style={{ paddingTop: 96, alignItems: 'center' }}
          accessibilityRole="progressbar"
          accessibilityLabel="Cargando"
        >
          <ActivityIndicator color={colors.text} />
        </View>
      )}
    </Screen>
  );
}
