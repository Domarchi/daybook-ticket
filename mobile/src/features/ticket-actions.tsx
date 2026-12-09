import { statusChangeProblem } from '@shared/ticket-status';
import { Check, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PRIORITY_LABELS, type Member, type Ticket } from '@/data';
import { radius, space, useTheme } from '@/theme';
import { Button, Chip, IconButton, Notice, Txt } from '@/ui';

const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;

export type TicketChange =
  { assigneeMemberId: string | null } | { priority: Ticket['priority'] } | { status: 'open' | 'resolved' | 'closed' };

/**
 * Who is responsible, how urgent it is and where it stands, in one sheet. Each tap is one change, sent at once;
 * `onChange` rejects with the server's own words (for example when someone else changed the ticket first).
 */
export function TicketActions({
  visible,
  ticket,
  staff,
  viewerId,
  onChange,
  onClose,
}: {
  visible: boolean;
  ticket: Ticket;
  staff: Member[];
  viewerId: string;
  onChange: (change: TicketChange) => Promise<void>;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply(change: TicketChange) {
    setBusy(true);
    setError(null);
    try {
      await onChange(change);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar el cambio.');
    } finally {
      setBusy(false);
    }
  }

  const can = (status: 'open' | 'resolved' | 'closed') =>
    ticket.status !== status && !statusChangeProblem(ticket.status, status);
  const assignees: { id: string | null; name: string }[] = [
    ...staff.map(member => ({ id: member.id, name: member.id === viewerId ? `${member.name} · tú` : member.name })),
    { id: null, name: 'Sin asignar' },
  ];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityLabel="Cerrar acciones" style={styles.scrim} onPress={onClose} />
      <View style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: bottom + space[4] }]}>
        <View style={[styles.handle, { backgroundColor: colors.border }]} />
        <View style={styles.header}>
          <Txt variant="heading" weight="semibold" accessibilityRole="header" style={styles.title}>
            Acciones del ticket
          </Txt>
          <IconButton label="Cerrar" onPress={onClose}>
            <X size={22} color={colors.text} />
          </IconButton>
        </View>
        <ScrollView contentContainerStyle={styles.content}>
          {error ? <Notice text={error} /> : null}
          <View style={styles.group}>
            <Txt variant="caption" weight="semibold" color="textMuted" accessibilityRole="header">
              RESPONSABLE
            </Txt>
            {assignees.map(person => {
              const selected = (ticket.assigneeMemberId ?? null) === person.id;
              return (
                <Pressable
                  key={person.id ?? 'none'}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, disabled: busy }}
                  disabled={busy || selected}
                  onPress={() => void apply({ assigneeMemberId: person.id })}
                  style={[styles.option, { borderBottomColor: colors.borderSubtle }]}
                >
                  <Txt weight={selected ? 'semibold' : 'regular'} style={styles.title}>
                    {person.name}
                  </Txt>
                  {selected ? <Check size={20} color={colors.success} /> : null}
                </Pressable>
              );
            })}
          </View>
          <View style={styles.group}>
            <Txt variant="caption" weight="semibold" color="textMuted" accessibilityRole="header">
              PRIORIDAD
            </Txt>
            <View style={styles.chips}>
              {PRIORITIES.map(priority => (
                <Chip
                  key={priority}
                  label={PRIORITY_LABELS[priority]}
                  selected={ticket.priority === priority}
                  onPress={() => {
                    if (!busy && ticket.priority !== priority) void apply({ priority });
                  }}
                />
              ))}
            </View>
          </View>
          <View style={styles.group}>
            <Txt variant="caption" weight="semibold" color="textMuted" accessibilityRole="header">
              ESTADO
            </Txt>
            {can('resolved') ? (
              <Button label="Marcar solucionado" busy={busy} onPress={() => void apply({ status: 'resolved' })} />
            ) : null}
            {can('closed') ? (
              <Button
                label="Cerrar ticket"
                variant="secondary"
                disabled={busy}
                onPress={() => void apply({ status: 'closed' })}
              />
            ) : null}
            {can('open') ? (
              <Button
                label="Reabrir"
                variant="secondary"
                disabled={busy}
                onPress={() => void apply({ status: 'open' })}
              />
            ) : null}
            {can('resolved') ? (
              <Txt variant="meta" color="textMuted">
                Al marcarlo solucionado, el cliente recibe la encuesta de satisfacción.
              </Txt>
            ) : null}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(17, 18, 15, 0.56)' },
  sheet: { maxHeight: '86%', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 10 },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: radius.pill },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8 },
  title: { flex: 1 },
  content: { gap: space[5], paddingHorizontal: 20, paddingTop: space[2], paddingBottom: space[2] },
  group: { gap: space[2] },
  option: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space[3], borderBottomWidth: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
