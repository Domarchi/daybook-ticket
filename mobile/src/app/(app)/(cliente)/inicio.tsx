import { contactPhoneNeedsConfirmation } from '@shared/contact-phone';
import { useRouter } from 'expo-router';
import { Bell, Inbox, Plus } from 'lucide-react-native';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  WorkspaceGate,
  clientStatus,
  clientTicketLabel,
  isOpen,
  ownFulfillmentsSchema,
  ticketNumber,
  useLoad,
  useWorkspace,
  type WorkspaceData,
} from '@/data';
import { ConfirmPhone } from '@/features/confirm-phone';
import { RequirementCard } from '@/features/requirement-card';
import { ago } from '@/format/time';
import { space, useTheme } from '@/theme';
import { Badge, BrandLockup, Button, Empty, IconButton, Notice, Screen, TicketStub, Txt } from '@/ui';

export default function ClientHome() {
  return <WorkspaceGate>{data => <Home data={data} />}</WorkspaceGate>;
}

function Home({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { request, refresh, revision, offline } = useWorkspace();
  const loadRequirements = useCallback(
    async () => (await request('/api/fulfillments/mine', { schema: ownFulfillmentsSchema })).data?.items ?? [],
    [request],
  );
  const requirements = useLoad(loadRequirements, revision);

  const { viewer } = data;
  const company = data.companies.find(item => item.id === viewer.customerCompanyId)?.name;
  const requirementIds = new Set((requirements.data ?? []).map(item => item.ticketId));
  const open = data.tickets.filter(ticket => isOpen(ticket) && !requirementIds.has(ticket.id));
  const tracked = (requirements.data ?? []).filter(item => item.stage !== 'delivered' && item.stage !== 'cancelled');
  const unread = data.alertsPage.unreadCount;

  return (
    <Screen onRefresh={refresh}>
      <View style={styles.top}>
        <BrandLockup markSize={32} />
        <IconButton label={unread ? `Avisos: ${unread} sin leer` : 'Avisos'} onPress={() => router.push('/avisos')}>
          <Bell size={22} color={colors.text} />
          {unread ? <View style={[styles.dot, { backgroundColor: colors.danger, borderColor: colors.bg }]} /> : null}
        </IconButton>
      </View>
      <View style={styles.heading}>
        <Txt variant="display" weight="bold" accessibilityRole="header">
          Hola, {viewer.name.split(/\s+/)[0]}.
        </Txt>
        {company ? <Txt color="textMuted">{company}</Txt> : null}
      </View>
      {offline ? <Notice tone="info" text="Sin conexión con Daybook. Lo que ves puede no estar al día." /> : null}
      <Button
        label="Nuevo ticket"
        icon={<Plus size={20} color={colors.actionText} />}
        onPress={() => router.push('/nuevo')}
      />
      {contactPhoneNeedsConfirmation(viewer) ? <ConfirmPhone phone={viewer.phone ?? ''} /> : null}

      <View style={styles.section}>
        <Txt variant="caption" weight="semibold" color="textMuted" accessibilityRole="header">
          EN CURSO
        </Txt>
        {open.length ? (
          open.slice(0, 5).map(ticket => {
            const status = clientStatus(ticket);
            return (
              <TicketStub
                key={ticket.id}
                number={ticketNumber(ticket.id)}
                title={ticket.subject}
                badge={<Badge label={status.label} tone={status.tone} />}
                trailing={`Actualizado ${ago(ticket.updatedAt)}`}
                accessibilityLabel={clientTicketLabel(ticket)}
                onPress={() => router.push(`/ticket/${ticket.id}`)}
              />
            );
          })
        ) : (
          <Empty
            icon={<Inbox size={22} color={colors.textMuted} />}
            title="No tienes tickets en curso"
            text="Cuando pidas ayuda, aquí verás en qué va."
          />
        )}
        {open.length > 5 ? (
          <Button label="Ver todos mis tickets" variant="secondary" onPress={() => router.push('/tickets')} />
        ) : null}
      </View>

      {tracked.length ? (
        <View style={styles.section}>
          <Txt variant="caption" weight="semibold" color="textMuted" accessibilityRole="header">
            REQUERIMIENTOS
          </Txt>
          {tracked.map(item => (
            <RequirementCard key={item.ticketId} item={item} onPress={() => router.push(`/ticket/${item.ticketId}`)} />
          ))}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginRight: -8 },
  heading: { gap: 4 },
  section: { gap: 10 },
  dot: { position: 'absolute', top: 9, right: 9, width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  spacer: { height: space[2] },
});
