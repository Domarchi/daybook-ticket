import { useRouter } from 'expo-router';
import { BellOff } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { WorkspaceGate, alertsPageSchema, ticketNumber, useWorkspace, type Alert, type WorkspaceData } from '@/data';
import { ago } from '@/format/time';
import { radius, space, useTheme } from '@/theme';
import { Button, Empty, Header, Screen, Txt } from '@/ui';

const EVENTS: Record<string, string> = {
  ticket_created: 'Ticket nuevo',
  agent_replied: 'Soporte respondió',
  client_replied: 'El cliente respondió',
  reminder: 'Recordatorio',
  escalation: 'Ticket por vencer',
  satisfaction_requested: 'Cuéntanos cómo te fue',
  member_mentioned: 'Te mencionaron',
  ticket_followed_update: 'Novedad en un ticket que sigues',
  ticket_assigned: 'Te asignaron un ticket',
};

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
      {back ? null : (
        <Txt variant="title" weight="bold" accessibilityRole="header">
          Avisos
        </Txt>
      )}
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
            const event = EVENTS[alert.event] ?? 'Novedad';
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
                <View style={[styles.dot, { backgroundColor: unread ? colors.brand : 'transparent' }]} />
                <View style={styles.text}>
                  <Txt weight={unread ? 'semibold' : 'regular'}>{event}</Txt>
                  <Txt variant="meta" color="textMuted" numberOfLines={2}>
                    {ticketNumber(alert.ticketId)} · {alert.subject}
                  </Txt>
                </View>
                <Txt variant="caption" color="textMuted">
                  {ago(alert.createdAt)}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Empty
          icon={<BellOff size={22} color={colors.textMuted} />}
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
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { flex: 1, gap: 2 },
});
