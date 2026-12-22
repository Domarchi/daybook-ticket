import Constants from 'expo-constants';
import {
  BookOpen,
  Settings2,
  Building,
  ChevronRight,
  Layers,
  LogOut,
  Phone,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react-native';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { WorkspaceGate, type WorkspaceData } from '@/data';
import { useSession } from '@/session';

import { DeleteAccount } from './delete-account';
import { memberRoleLabel } from './people/model';
import { brand, space, useTheme } from '@/theme';
import { Avatar, Button, Card, Hero, Screen, SectionLabel, Txt } from '@/ui';

/** Who is signed in, where, and the way out. The same for clients and the support team. */
export function Account() {
  return <WorkspaceGate>{data => <AccountScreen data={data} />}</WorkspaceGate>;
}

function AccountScreen({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const router = useRouter();
  const help = viewerHelp(data);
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
    // The profile, in the web's words: the team, and a client who manages their company (a plain client has no row).
    ...(viewer.role === 'client' && viewer.companyAccess !== 'manager'
      ? []
      : [{ icon: ShieldCheck, label: 'Rol', value: memberRoleLabel(viewer) }]),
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
      <View style={styles.group}>
        <SectionLabel label="Tu cuenta" />
        <LinkRow
          icon={<ShieldCheck size={20} color={colors.brand} />}
          title="Seguridad"
          detail="Verificación en dos pasos y sesiones abiertas"
          onPress={() => router.push('/seguridad')}
        />
        {viewer.role !== 'client' ? (
          <LinkRow
            icon={<Settings2 size={20} color={colors.brand} />}
            title="Administración"
            detail="Disponibilidad, respuestas guardadas, enlaces y ajustes"
            onPress={() => router.push('/admin')}
          />
        ) : null}
        {help ? (
          <LinkRow
            icon={<BookOpen size={20} color={colors.brand} />}
            title="Centro de ayuda"
            detail="Respuestas a las dudas más comunes"
            onPress={() => router.push('/ayuda')}
          />
        ) : null}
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
      <DeleteAccount data={data} />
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

/** The help centre is offered when the workspace has the knowledge function on and something to read. */
function viewerHelp(data: WorkspaceData): boolean {
  return Boolean(data.evolution?.features?.knowledge) && Boolean(data.articles?.length);
}

function LinkRow({
  icon,
  title,
  detail,
  onPress,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.link,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
      ]}
    >
      {icon}
      <View style={styles.rowText}>
        <Txt weight="semibold">{title}</Txt>
        <Txt variant="meta" color="textMuted">
          {detail}
        </Txt>
      </View>
      <ChevronRight size={20} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[4],
    borderWidth: 1,
    borderRadius: 12,
  },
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
