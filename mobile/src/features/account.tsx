import Constants from 'expo-constants';
import { StyleSheet, View } from 'react-native';

import { WorkspaceGate, type WorkspaceData } from '@/data';
import { useSession } from '@/session';
import { space } from '@/theme';
import { Button, Card, Screen, Txt } from '@/ui';

/** Who is signed in, where, and the way out. The same for clients and the support team. */
export function Account() {
  return <WorkspaceGate>{data => <AccountScreen data={data} />}</WorkspaceGate>;
}

const ROLE_LABELS = { owner: 'Propietario', admin: 'Administrador', agent: 'Agente', client: 'Cliente' } as const;

function AccountScreen({ data }: { data: WorkspaceData }) {
  const { state, chooseWorkspace, signOut } = useSession();
  if (state.status !== 'signed-in') return null;
  const { viewer } = data;
  const company = data.companies.find(item => item.id === viewer.customerCompanyId)?.name;
  const others = state.workspaces.filter(item => item.id !== state.workspace.id);
  return (
    <Screen>
      <Txt variant="title" weight="bold" accessibilityRole="header">
        Cuenta
      </Txt>
      <Card style={styles.card}>
        <Row label="Nombre" value={viewer.name} />
        <Row label="Correo" value={viewer.email} />
        {viewer.phone ? <Row label="Celular" value={viewer.phone} /> : null}
        {company ? <Row label="Empresa" value={company} /> : null}
        <Row label="Espacio" value={state.workspace.brandName || state.workspace.name} />
        {viewer.role === 'client' ? null : <Row label="Rol" value={ROLE_LABELS[viewer.role]} />}
      </Card>
      {others.length ? (
        <View style={styles.group}>
          <Txt variant="caption" weight="semibold" color="textMuted" accessibilityRole="header">
            CAMBIAR DE ESPACIO
          </Txt>
          {others.map(item => (
            <Button
              key={item.id}
              variant="secondary"
              label={item.brandName || item.name}
              onPress={() => chooseWorkspace(item.id)}
            />
          ))}
        </View>
      ) : null}
      <Button label="Cerrar sesión" variant="secondary" onPress={() => void signOut()} />
      <Txt variant="caption" color="textMuted" style={styles.version}>
        Daybook Ticket {Constants.expoConfig?.version ?? ''}
      </Txt>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${value}`}>
      <Txt variant="meta" color="textMuted">
        {label}
      </Txt>
      <Txt selectable>{value}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space[3], padding: space[4] },
  row: { gap: 2 },
  group: { gap: space[3] },
  version: { textAlign: 'center' },
});
