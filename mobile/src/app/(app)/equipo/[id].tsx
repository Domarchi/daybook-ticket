import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { WorkspaceGate, equipmentHistorySchema, inventorySchema, ticketNumber, useLoad, useWorkspace } from '@/data';
import { EquipmentTile } from '@/features/equipment-icon';
import { ChoiceRow } from '@/features/form-parts';
import { dayLabel } from '@/format/time';
import { radius, space, useTheme } from '@/theme';
import { Avatar, Button, Card, Header, Notice, Screen, SectionLabel, Sheet, Txt } from '@/ui';

export default function EquipmentDetail() {
  return <WorkspaceGate>{() => <EquipmentScreen />}</WorkspaceGate>;
}

/** One piece of equipment: its data, who has it, its history and tickets; the team assigns, frees or retires it. */
function EquipmentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const [assigning, setAssigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The list holds the item and the clients it can go to; retired equipment is only in the «archived» list.
  const loadItem = useCallback(async () => {
    for (const filter of ['all', 'archived']) {
      const inventory = (await request(`/api/equipment?filter=${filter}`, { schema: inventorySchema })).data;
      const item = inventory?.equipment.find(entry => entry.id === id);
      if (item) return { item, clients: inventory?.clients ?? [] };
    }
    return null;
  }, [request, id]);
  const loadHistory = useCallback(
    async () => (await request(`/api/equipment/${id}`, { schema: equipmentHistorySchema })).data,
    [request, id],
  );
  const found = useLoad(loadItem);
  const history = useLoad(loadHistory);
  const item = found.data?.item;
  const candidates = (found.data?.clients ?? []).filter(client => client.companyId === item?.companyId);

  async function change(body: Record<string, unknown>) {
    if (!item) return;
    setBusy(true);
    setError(null);
    try {
      await request(`/api/equipment/${item.id}`, { method: 'PATCH', body: { ...body, expectedVersion: item.version } });
      await Promise.all([found.reload(), history.reload(), refresh()]);
      setAssigning(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar el cambio.');
    } finally {
      setBusy(false);
    }
  }

  if (!item)
    return (
      <Screen top={<Header title="Equipo" />}>
        {found.loading ? null : <Notice text={found.error ?? 'Este equipo ya no está en el inventario.'} />}
      </Screen>
    );

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} top={<Header title={item.assetTag ?? 'Equipo'} mono />}>
      <Card style={styles.card}>
        <View style={styles.title}>
          <EquipmentTile category={item.category} size={56} />
          <View style={styles.fill}>
            <Txt variant="heading" weight="mono" selectable>
              {item.assetTag ?? 'Sin etiqueta'}
            </Txt>
            <Txt color="textMuted">{[item.category, item.model].filter(Boolean).join(' · ')}</Txt>
          </View>
        </View>
        <Line label="N° de serie" value={item.serial || 'Falta'} mono />
        <Line label="Empresa" value={item.companyName ?? '—'} />
        <Line label="Asignado a" value={item.archived ? 'De baja' : (item.assignedName ?? 'Sin asignar')} />
      </Card>
      {error ? <Notice text={error} /> : null}
      {item.archived ? (
        <Button label="Reactivar" variant="secondary" busy={busy} onPress={() => void change({ archived: false })} />
      ) : (
        <View style={styles.group}>
          <Button
            label={item.assignedMemberId ? 'Reasignar' : 'Asignar a un cliente'}
            disabled={busy}
            onPress={() => setAssigning(true)}
          />
          {item.assignedMemberId ? (
            <Button
              label="Quitar asignación"
              variant="secondary"
              disabled={busy}
              onPress={() => void change({ assignedMemberId: null })}
            />
          ) : null}
          <Button
            label="Dar de baja"
            variant="secondary"
            disabled={busy}
            onPress={() =>
              Alert.alert(
                'Dar de baja',
                'Sale del inventario activo y de los tickets nuevos. Puedes reactivarlo después.',
                [
                  { text: 'Cancelar', style: 'cancel' },
                  { text: 'Dar de baja', style: 'destructive', onPress: () => void change({ archived: true }) },
                ],
              )
            }
          />
        </View>
      )}

      <View style={styles.group}>
        <SectionLabel label="Tickets" count={history.data?.tickets.length} />
        {(history.data?.tickets ?? []).map(ticket => (
          <Pressable
            key={ticket.id}
            accessibilityRole="button"
            onPress={() => router.push(`/atender/${ticket.id}`)}
            style={({ pressed }) => [
              styles.ticket,
              {
                backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <Txt variant="meta" weight="mono" color="textMuted">
              {ticketNumber(ticket.id)}
            </Txt>
            <Txt style={styles.fill} numberOfLines={2}>
              {ticket.subject}
            </Txt>
          </Pressable>
        ))}
        {history.data && !history.data.tickets.length ? (
          <Txt variant="meta" color="textMuted">
            Ningún ticket lo ha nombrado.
          </Txt>
        ) : null}
      </View>

      <View style={styles.group}>
        <SectionLabel label="Historial" />
        {(history.data?.entries ?? []).map((entry, index) => (
          <View key={index} style={[styles.entry, { borderLeftColor: colors.focus }]}>
            <Txt variant="meta">{entry.text}</Txt>
            <Txt variant="caption" color="textMuted">
              {[entry.actorName, dayLabel(entry.at)].filter(Boolean).join(' · ')}
            </Txt>
          </View>
        ))}
        {history.data && !history.data.entries.length ? (
          <Txt variant="meta" color="textMuted">
            Sin cambios registrados.
          </Txt>
        ) : null}
      </View>

      {assigning ? (
        <Sheet visible title="Asignar a" onClose={() => setAssigning(false)}>
          <Txt variant="meta" color="textMuted">
            Clientes activos de {item.companyName ?? 'su empresa'}.
          </Txt>
          {candidates.map(client => (
            <ChoiceRow
              key={client.id}
              icon={<Avatar name={client.name} size={32} />}
              title={client.name}
              detail={client.email}
              selected={client.id === item.assignedMemberId}
              onPress={() => {
                if (!busy && client.id !== item.assignedMemberId) void change({ assignedMemberId: client.id });
              }}
            />
          ))}
          {!candidates.length ? (
            <Txt color="textMuted">Esta empresa no tiene clientes activos. Invítalos desde Personas.</Txt>
          ) : null}
        </Sheet>
      ) : null}
    </Screen>
  );
}

function Line({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.line, { borderTopColor: colors.borderSubtle }]}
      accessible
      accessibilityLabel={`${label}: ${value}`}
    >
      <Txt variant="meta" color="textMuted">
        {label}
      </Txt>
      <Txt variant="meta" weight={mono ? 'mono' : 'semibold'} selectable style={styles.value}>
        {value}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { gap: space[3], padding: space[4] },
  title: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: space[3],
    paddingTop: space[3],
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  value: { flexShrink: 1, textAlign: 'right' },
  group: { gap: space[2] },
  ticket: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    borderWidth: 1,
    borderRadius: radius.card,
  },
  entry: { gap: 2, paddingLeft: space[3], borderLeftWidth: 3 },
});
