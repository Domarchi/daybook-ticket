import Constants from 'expo-constants';
import { Building, Layers, LogOut, Phone, ShieldCheck, type LucideIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { WorkspaceGate, type WorkspaceData } from '@/data';
import { useSession } from '@/session';
import { brand, space, useTheme } from '@/theme';
import { Avatar, Button, Card, Hero, Screen, SectionLabel, Txt } from '@/ui';

/** Who is signed in, where, and the way out. The same for clients and the support team. */
export function Account() {
  return <WorkspaceGate>{data => <AccountScreen data={data} />}</WorkspaceGate>;
}

const ROLE_LABELS = { owner: 'Propietario', admin: 'Administrador', agent: 'Agente', client: 'Cliente' } as const;

function AccountScreen({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const { state, chooseWorkspace, signOut } = useSession();
  if (state.status !== 'signed-in') return null;
  const { viewer } = data;
  const company = data.companies.find(item => item.id === viewer.customerCompanyId)?.name;
  const space_ = state.workspace.brandName || state.workspace.name;
  const others = state.workspaces.filter(item => item.id !== state.workspace.id);
  const rows: { icon: LucideIcon; label: string; value: string }[] = [
    ...(viewer.phone ? [{ icon: Phone, label: 'Celular', value: viewer.phone }] : []),
    ...(company ? [{ icon: Building, label: 'Empresa', value: company }] : []),
    { icon: Layers, label: 'Espacio', value: space_ },
    ...(viewer.role === 'client' ? [] : [{ icon: ShieldCheck, label: 'Rol', value: ROLE_LABELS[viewer.role] }]),
  ];
  return (
    <Screen>
      <Hero>
        <View style={styles.who}>
          <Avatar name={viewer.name} size={56} onDark />
          <View style={styles.whoText}>
            <Txt variant="heading" weight="bold" accessibilityRole="header" style={{ color: brand.cream }}>
              {viewer.name}
            </Txt>
            <Txt variant="meta" selectable style={{ color: brand.creamMuted }}>
              {viewer.email}
            </Txt>
          </View>
        </View>
      </Hero>
      <View style={styles.group}>
        <SectionLabel label="Tus datos" />
        <Card>
          {rows.map((row, index) => (
            <View
              key={row.label}
              style={[styles.row, index > 0 && { borderTopColor: colors.borderSubtle, borderTopWidth: 1 }]}
              accessible
              accessibilityLabel={`${row.label}: ${row.value}`}
            >
              <row.icon size={20} color={colors.brand} />
              <View style={styles.rowText}>
                <Txt variant="caption" color="textMuted">
                  {row.label}
                </Txt>
                <Txt selectable>{row.value}</Txt>
              </View>
            </View>
          ))}
        </Card>
      </View>
      {others.length ? (
        <View style={styles.group}>
          <SectionLabel label="Cambiar de espacio" />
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
      <Button
        label="Cerrar sesión"
        variant="secondary"
        icon={<LogOut size={20} color={colors.text} />}
        onPress={() => void signOut()}
      />
      <Txt variant="caption" color="textMuted" style={styles.version}>
        Daybook Ticket {Constants.expoConfig?.version ?? ''}
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({
  who: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  whoText: { flex: 1, gap: 2 },
  group: { gap: space[3] },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: space[4],
    paddingVertical: space[3],
  },
  rowText: { flex: 1, gap: 2 },
  version: { textAlign: 'center' },
});
