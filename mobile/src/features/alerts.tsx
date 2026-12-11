import { useRouter } from 'expo-router';
import {
  AlarmClock,
  AtSign,
  BellOff,
  BellRing,
  Clock,
  Inbox,
  MessageSquare,
  MessageSquareReply,
  Star,
  UserPlus,
  type LucideIcon,
} from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { WorkspaceGate, alertsPageSchema, ticketNumber, useWorkspace, type Alert, type WorkspaceData } from '@/data';
import { ago } from '@/format/time';
import { radius, space, useTheme, type ColorName } from '@/theme';
import { Button, Empty, Header, PageTitle, Screen, Txt } from '@/ui';

type EventLook = { label: string; icon: LucideIcon; ink: ColorName; fill: ColorName };
const EVENTS: Record<string, EventLook> = {
  ticket_created: { label: 'Ticket nuevo', icon: Inbox, ink: 'info', fill: 'infoSoft' },
  agent_replied: { label: 'Soporte respondió', icon: MessageSquareReply, ink: 'brand', fill: 'brandSoft' },
  client_replied: { label: 'El cliente respondió', icon: MessageSquare, ink: 'brand', fill: 'brandSoft' },
  reminder: { label: 'Recordatorio', icon: AlarmClock, ink: 'warning', fill: 'warningSoft' },
  escalation: { label: 'Ticket por vencer', icon: Clock, ink: 'danger', fill: 'dangerSoft' },
  satisfaction_requested: { label: 'Cuéntanos cómo te fue', icon: Star, ink: 'success', fill: 'successSoft' },
  member_mentioned: { label: 'Te mencionaron', icon: AtSign, ink: 'info', fill: 'infoSoft' },
  ticket_followed_update: {
    label: 'Novedad en un ticket que sigues',
    icon: BellRing,
    ink: 'textSoft',
    fill: 'surfaceMuted',
  },
  ticket_assigned: { label: 'Te asignaron un ticket', icon: UserPlus, ink: 'info', fill: 'infoSoft' },
};
const OTHER: EventLook = { label: 'Novedad', icon: BellRing, ink: 'textSoft', fill: 'surfaceMuted' };

/**
 * The latest news about the person's tickets. Opening one marks it as read. It is a screen of its own for clients
 * (`back`) and a tab for the support team.
 */
export function Alerts({ back = false }: { back?: boolean }) {
  return <WorkspaceGate>{data => <AlertsScreen data={data} back={back} />}</WorkspaceGate>;
}

function AlertsScreen({ data, back }: { data: WorkspaceData; back: boolean }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const { items, unreadCount } = data.alertsPage;

  async function markRead(body: { ids: string[] } | { all: true }) {
    await request('/api/alerts', {
      method: 'PATCH',
      body,
      headers: { 'x-daybook-member-id': data.viewer.id },
      schema: alertsPageSchema,
    });
    await refresh();
  }

  function open(alert: Alert) {
    if (!alert.readAt && !alert.historical) void markRead({ ids: [alert.id] }).catch(() => undefined);
    router.push(data.viewer.role === 'client' ? `/ticket/${alert.ticketId}` : `/atender/${alert.ticketId}`);
  }

  return (
    <Screen
      top={back ? <Header title="Avisos" /> : undefined}
      onRefresh={refresh}
      edges={back ? ['top', 'left', 'right', 'bottom'] : ['top', 'left', 'right']}
    >
      {back ? null : <PageTitle title="Avisos" subtitle={unreadCount ? `${unreadCount} sin leer` : 'Estás al día.'} />}
      {unreadCount ? (
        <Button
          label="Marcar todos como leídos"
          variant="secondary"
          onPress={() => void markRead({ all: true }).catch(() => undefined)}
        />
      ) : null}
      {items.length ? (
        <View style={styles.list}>
          {items.map(alert => {
            const unread = !alert.readAt && !alert.historical;
            const look = EVENTS[alert.event] ?? OTHER;
            const event = look.label;
            return (
              <Pressable
                key={alert.id}
                accessibilityRole="button"
                accessibilityLabel={`${unread ? 'Sin leer. ' : ''}${event}: ${alert.subject}. ${ago(alert.createdAt)}.`}
                onPress={() => open(alert)}
                style={({ pressed }) => [
                  styles.item,
                  {
                    backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <View style={[styles.icon, { backgroundColor: colors[look.fill] }]}>
                  <look.icon size={20} color={colors[look.ink]} />
                </View>
                <View style={styles.text}>
                  <Txt weight={unread ? 'semibold' : 'regular'}>{event}</Txt>
                  <Txt variant="meta" color="textMuted" numberOfLines={2}>
                    {ticketNumber(alert.ticketId)} · {alert.subject}
                  </Txt>
                </View>
                <View style={styles.side}>
                  <Txt variant="caption" color="textMuted">
                    {ago(alert.createdAt)}
                  </Txt>
                  {unread ? <View style={[styles.dot, { backgroundColor: colors.brand }]} /> : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Empty
          icon={<BellOff size={26} color={colors.brand} />}
          title="No tienes avisos"
          text={
            data.viewer.role === 'client'
              ? 'Aquí verás cuando soporte responda uno de tus tickets.'
              : 'Aquí verás los tickets nuevos, las respuestas de los clientes y lo que te asignen.'
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[2] },
  item: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    borderWidth: 1,
    borderRadius: radius.card,
  },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  side: { alignItems: 'flex-end', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  text: { flex: 1, gap: 2 },
});
