import { useCallback } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import {
  ACTIVITY_LABELS,
  DELAY_REASONS,
  PRIORITY_LABELS,
  STAGE_LABELS,
  ticketEventsSchema,
  useLoad,
  useWorkspace,
  type TicketEvent,
  type WorkspaceData,
} from '@/data';
import { clock, dayLabel, longDate } from '@/format/time';
import { space, useTheme } from '@/theme';
import { Button, Notice, Sheet, Txt } from '@/ui';

const STATUS_WORDS: Record<string, string> = {
  open: 'Abierto',
  pending: 'Abierto',
  resolved: 'Solucionado',
  closed: 'Cerrado',
};

function parse(value: string | null | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value ?? '');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** The changed value in words, the way the web desk writes it. */
export function describeValue(
  event: Pick<TicketEvent, 'action'>,
  value: string | null | undefined,
  people: { members: WorkspaceData['members']; companies: WorkspaceData['companies'] },
): string {
  const { action } = event;
  if (action.startsWith('fulfillment')) {
    const after = parse(value);
    if (action === 'fulfillment_delay') {
      const reason = DELAY_REASONS.find(item => item.id === after.reason)?.label ?? 'Otro';
      const day = text(after.expectedOn);
      return `Retraso: ${reason}${day ? ` · nueva fecha ${longDate(day)}` : ''}${text(after.note) ? ` · ${text(after.note)}` : ''}`;
    }
    if (action === 'fulfillment_receipt') return 'Recepción confirmada por quien lo pidió';
    if (action === 'fulfillment_date')
      return `Fecha comprometida: ${text(after.expectedOn) ? longDate(text(after.expectedOn)) : 'sin fecha'}`;
    const stage = text(after.stage) as keyof typeof STAGE_LABELS;
    if (stage === 'delivered' && text(after.assetTag))
      return `${STAGE_LABELS.delivered} · equipo ${text(after.assetTag)}`;
    return `${STAGE_LABELS[stage] ?? 'Etapa actualizada'}${text(after.reason) ? ` · ${text(after.reason)}` : ''}`;
  }
  if (value === null || value === undefined || value === '') {
    if (action === 'assigneeMemberId') return 'Sin asignar';
    if (action === 'customerCompanyId') return 'Sin empresa';
    return 'Sin valor';
  }
  if (STATUS_WORDS[value]) return STATUS_WORDS[value];
  if (action === 'isTest') return value === 'true' ? 'Prueba' : 'Uso real';
  if (action === 'assigneeMemberId' || action === 'requesterMemberId')
    return people.members.find(member => member.id === value)?.name ?? 'Cuenta anterior';
  if (action === 'customerCompanyId')
    return people.companies.find(company => company.id === value)?.name ?? 'Empresa anterior';
  if (action === 'automatic_assignment') return text(parse(value).name) || 'Responsable asignado';
  // A classification change is stored already in words («Conectividad · Red WiFi / Sin pedido»).
  if (value in PRIORITY_LABELS) return PRIORITY_LABELS[value as keyof typeof PRIORITY_LABELS];
  return value;
}

/**
 * Every change of the ticket, oldest first: who did what and when. Only the team sees it, as on the web. Mount it
 * when it opens: it loads then.
 */
export function TicketActivity({
  ticketId,
  data,
  visible,
  onClose,
}: {
  ticketId: number;
  data: WorkspaceData;
  visible: boolean;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const load = useCallback(
    async () => (await request(`/api/tickets/${ticketId}/events`, { schema: ticketEventsSchema })).data?.events ?? [],
    [request, ticketId],
  );
  const events = useLoad(load);
  const items = events.data ?? [];
  return (
    <Sheet visible={visible} title="Actividad del ticket" onClose={onClose}>
      {events.error && !events.data ? (
        <>
          <Notice text={events.error} />
          <Button label="Reintentar" variant="secondary" onPress={() => void events.reload()} />
        </>
      ) : events.loading && !items.length ? (
        <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel="Cargando la actividad">
          <ActivityIndicator color={colors.text} />
        </View>
      ) : items.length ? (
        <View style={styles.list}>
          {items.map(event => {
            const title = ACTIVITY_LABELS[event.action] ?? 'Actualización del ticket';
            const changed =
              event.beforeValue != null || event.afterValue != null
                ? `${event.beforeValue != null ? `${describeValue(event, event.beforeValue, data)} → ` : ''}${describeValue(event, event.afterValue, data)}`
                : '';
            return (
              <View
                key={String(event.id)}
                style={[styles.item, { borderLeftColor: colors.focus }]}
                accessible
                accessibilityLabel={`${title}. ${event.actorName ?? ''}${changed ? `. ${changed}` : ''}. ${dayLabel(event.createdAt)}, ${clock(event.createdAt)}.`}
              >
                <View style={styles.itemHead}>
                  <Txt weight="semibold" style={styles.fill}>
                    {title}
                  </Txt>
                  <Txt variant="caption" color="textMuted">
                    {dayLabel(event.createdAt)} {clock(event.createdAt)}
                  </Txt>
                </View>
                <Txt variant="meta" color="textMuted">
                  {[event.actorName, changed].filter(Boolean).join(' · ')}
                </Txt>
              </View>
            );
          })}
        </View>
      ) : (
        <Txt color="textMuted">Sin cambios registrados.</Txt>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: space[6], alignItems: 'center' },
  list: { gap: space[3] },
  item: { gap: 2, paddingLeft: space[3], borderLeftWidth: 3 },
  itemHead: { flexDirection: 'row', alignItems: 'baseline', gap: space[2] },
  fill: { flex: 1 },
});
