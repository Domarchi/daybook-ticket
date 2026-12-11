import { statusChangeProblem } from '@shared/ticket-status';
import { Check, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FAULT_GROUPS, PRIORITY_LABELS, REQUIREMENTS, type Member, type Ticket, type WorkspaceData } from '@/data';
import { radius, space, useTheme } from '@/theme';
import { Button, Chip, IconButton, Notice, Txt } from '@/ui';

const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;

export type Category = { faultGroup: string | null; faultElement: string | null; requirement: string | null };

export type TicketChange =
  | { assigneeMemberId: string | null }
  | { priority: Ticket['priority'] }
  | { status: 'open' | 'resolved' | 'closed' }
  | { customerCompanyId: string | null }
  | { category: Category };

/** How the classification was decided, the web's words. */
export function categoryNote(ticket: Pick<Ticket, 'categorySource' | 'categoryConfidence'>): string {
  if (ticket.categorySource === 'manual') return 'Revisada por el equipo.';
  if (ticket.categorySource === 'bot')
    return ticket.categoryConfidence === 'low'
      ? 'Sugerida automáticamente con poca certeza: revísala.'
      : 'Sugerida automáticamente a partir de la descripción.';
  return 'Ticket anterior a la clasificación automática.';
}

/**
 * Who is responsible, how urgent it is and where it stands, in one sheet. Each tap is one change, sent at once;
 * `onChange` rejects with the server's own words (for example when someone else changed the ticket first).
 */
export function TicketActions({
  visible,
  ticket,
  staff,
  companies,
  viewerId,
  onChange,
  onClose,
}: {
  visible: boolean;
  ticket: Ticket;
  staff: Member[];
  companies: WorkspaceData['companies'];
  viewerId: string;
  onChange: (change: TicketChange) => Promise<void>;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved: Category = {
    faultGroup: ticket.faultGroup ?? null,
    faultElement: ticket.faultElement ?? null,
    requirement: ticket.requirement ?? null,
  };
  const [draft, setDraft] = useState<{ version: number; category: Category } | null>(null);
  // A new version of the ticket (someone else's change) drops what was being chosen here.
  const category = draft?.version === ticket.version ? draft.category : saved;
  const setCategory = (next: Category) => setDraft({ version: ticket.version, category: next });
  const group = FAULT_GROUPS.find(item => item.id === category.faultGroup);
  const categoryChanged =
    category.faultGroup !== saved.faultGroup ||
    category.faultElement !== saved.faultElement ||
    category.requirement !== saved.requirement;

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
              CLASIFICACIÓN
            </Txt>
            <Txt variant="meta" color="textMuted">
              {categoryNote(ticket)}
            </Txt>
            <Txt variant="meta" weight="semibold" color="textSoft">
              Qué falla
            </Txt>
            <View style={styles.chips}>
              <Chip
                label="Nada falla"
                selected={category.faultGroup === null}
                onPress={() => setCategory({ ...category, faultGroup: null, faultElement: null })}
              />
              {FAULT_GROUPS.map(item => (
                <Chip
                  key={item.id}
                  label={item.label}
                  selected={category.faultGroup === item.id}
                  onPress={() => setCategory({ ...category, faultGroup: item.id, faultElement: null })}
                />
              ))}
            </View>
            {group && group.elements.length ? (
              <View style={styles.chips}>
                {group.elements.map(item => (
                  <Chip
                    key={item.id}
                    label={item.label}
                    selected={category.faultElement === item.id}
                    onPress={() => setCategory({ ...category, faultElement: item.id })}
                  />
                ))}
              </View>
            ) : null}
            <Txt variant="meta" weight="semibold" color="textSoft">
              Qué pide
            </Txt>
            <View style={styles.chips}>
              <Chip
                label="Nada"
                selected={category.requirement === null}
                onPress={() => setCategory({ ...category, requirement: null })}
              />
              {REQUIREMENTS.map(item => (
                <Chip
                  key={item.id}
                  label={item.label}
                  selected={category.requirement === item.id}
                  onPress={() => setCategory({ ...category, requirement: item.id })}
                />
              ))}
            </View>
            {categoryChanged || ticket.categorySource !== 'manual' ? (
              <Button
                label={categoryChanged ? 'Guardar clasificación' : 'Confirmar clasificación'}
                variant="secondary"
                disabled={busy}
                onPress={() => void apply({ category })}
              />
            ) : null}
          </View>
          <View style={styles.group}>
            <Txt variant="caption" weight="semibold" color="textMuted" accessibilityRole="header">
              EMPRESA
            </Txt>
            <View style={styles.chips}>
              <Chip
                label="Sin empresa"
                selected={!ticket.customerCompanyId}
                onPress={() => {
                  if (!busy && ticket.customerCompanyId) void apply({ customerCompanyId: null });
                }}
              />
              {companies.map(company => (
                <Chip
                  key={company.id}
                  label={company.name}
                  selected={ticket.customerCompanyId === company.id}
                  onPress={() => {
                    if (!busy && ticket.customerCompanyId !== company.id) void apply({ customerCompanyId: company.id });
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
