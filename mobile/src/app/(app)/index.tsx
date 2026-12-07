import { View } from 'react-native';

import { isStaff, useSession } from '@/session';
import { BrandLockup, Button, Card, Screen, Txt } from '@/ui';

const ROLE_LABELS = { owner: 'Propietario', admin: 'Administrador', agent: 'Agente', client: 'Cliente' } as const;

/**
 * Home once signed in. This delivery only proves the session: who the person is, in which space and with what
 * role. The client and support screens replace it in the next deliveries.
 */
export default function Home() {
  const { state, chooseWorkspace, signOut } = useSession();
  if (state.status !== 'signed-in') return null;
  const { identity, workspace, workspaces } = state;
  return (
    <Screen>
      <BrandLockup />
      <View style={{ gap: 4 }}>
        <Txt variant="display" weight="bold" accessibilityRole="header">
          Hola, {identity.name.split(/\s+/)[0]}.
        </Txt>
        <Txt color="textMuted">{identity.email}</Txt>
      </View>
      <Card style={{ padding: 16, gap: 4 }}>
        <Txt variant="caption" weight="semibold" color="textMuted">
          ESPACIO
        </Txt>
        <Txt variant="heading" weight="semibold">
          {workspace.brandName || workspace.name}
        </Txt>
        <Txt color="textMuted">
          {ROLE_LABELS[workspace.role]} · {isStaff(workspace.role) ? 'atiendes tickets' : 'pides soporte'}
        </Txt>
      </Card>
      {workspaces.length > 1 ? (
        <View style={{ gap: 12 }}>
          <Txt variant="caption" weight="semibold" color="textMuted">
            TUS OTROS ESPACIOS
          </Txt>
          {workspaces
            .filter(item => item.id !== workspace.id)
            .map(item => (
              <Button
                key={item.id}
                variant="secondary"
                label={`${item.brandName || item.name} · ${ROLE_LABELS[item.role]}`}
                onPress={() => chooseWorkspace(item.id)}
              />
            ))}
        </View>
      ) : null}
      <Button label="Cerrar sesión" variant="secondary" onPress={() => void signOut()} />
    </Screen>
  );
}
