import { View } from 'react-native';

import { useSession } from '@/session';
import { BrandLockup, Button, Card, Notice, Screen, Txt } from '@/ui';

const ROLE_LABELS = { owner: 'Propietario', admin: 'Administrador', agent: 'Agente', client: 'Cliente' } as const;

/** Provisional home for the support team: the inbox arrives with the next delivery. */
export default function StaffHome() {
  const { state, signOut } = useSession();
  if (state.status !== 'signed-in') return null;
  const { identity, workspace } = state;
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
        <Txt color="textMuted">{ROLE_LABELS[workspace.role]}</Txt>
      </Card>
      <Notice
        tone="info"
        text="La bandeja del equipo de soporte llega en la próxima versión. Por ahora, atiende los tickets desde la web."
      />
      <Button label="Cerrar sesión" variant="secondary" onPress={() => void signOut()} />
    </Screen>
  );
}
