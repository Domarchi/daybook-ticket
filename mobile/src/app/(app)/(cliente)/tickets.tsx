import { useRouter } from 'expo-router';
import { Inbox } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import {
  clientStatus,
  clientTicketLabel,
  ticketNumber,
  ticketPageSchema,
  useLoad,
  useWorkspace,
  type Ticket,
} from '@/data';
import { ago } from '@/format/time';
import { useTheme } from '@/theme';
import { Badge, Button, Chip, Empty, Notice, PageTitle, Screen, TicketStub } from '@/ui';

const FILTERS = [
  { queue: 'open', label: 'En curso', empty: 'No tienes tickets en curso' },
  { queue: 'resolved', label: 'Solucionados', empty: 'Aún no hay tickets solucionados' },
  { queue: 'closed', label: 'Cerrados', empty: 'Aún no hay tickets cerrados' },
  { queue: 'all', label: 'Todos', empty: 'Aún no has creado tickets' },
] as const;
type Queue = (typeof FILTERS)[number]['queue'];

/** Every ticket of the person, newest activity first, filtered by where it stands. */
export default function ClientTickets() {
  const router = useRouter();
  const { colors } = useTheme();
  const { data, request, revision } = useWorkspace();
  // A company manager sees every ticket of their company, as on the web («Tickets de mi empresa»).
  const manager = data?.viewer.companyAccess === 'manager' && Boolean(data.viewer.customerCompanyId);
  const [queue, setQueue] = useState<Queue>('open');
  const [more, setMore] = useState<{ queue: Queue; items: Ticket[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const loadFirst = useCallback(
    async () => (await request(`/api/tickets/search?queue=${queue}&limit=30`, { schema: ticketPageSchema })).data,
    [request, queue],
  );
  const first = useLoad(loadFirst, revision);
  // Older pages are kept only while the same filter is open.
  const extra = more?.queue === queue ? more : null;
  const items = [...(first.data?.items ?? []), ...(extra?.items ?? [])];
  const cursor = extra ? extra.cursor : (first.data?.nextCursor ?? null);
  const filter = FILTERS.find(item => item.queue === queue) ?? FILTERS[0];

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = (
        await request(`/api/tickets/search?queue=${queue}&limit=30&cursor=${encodeURIComponent(cursor)}`, {
          schema: ticketPageSchema,
        })
      ).data;
      if (page) setMore({ queue, items: [...(extra?.items ?? []), ...page.items], cursor: page.nextCursor ?? null });
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <Screen onRefresh={first.reload}>
      <PageTitle
        title={manager ? 'Tickets de mi empresa' : 'Mis tickets'}
        subtitle={
          manager
            ? 'Lo que ha pedido tu empresa a soporte, con lo último arriba.'
            : 'Todo lo que has pedido a soporte, con lo último arriba.'
        }
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.chips}
      >
        {FILTERS.map(item => (
          <Chip
            key={item.queue}
            label={item.label}
            selected={item.queue === queue}
            onPress={() => setQueue(item.queue)}
          />
        ))}
      </ScrollView>
      {first.error && !first.data ? <Notice text={first.error} /> : null}
      <View style={styles.list}>
        {items.map(ticket => {
          const status = clientStatus(ticket);
          return (
            <TicketStub
              key={ticket.id}
              number={ticketNumber(ticket.id)}
              title={ticket.subject}
              subtitle={manager ? `Solicitado por ${ticket.requesterName}` : undefined}
              badge={<Badge label={status.label} tone={status.tone} />}
              tone={status.tone}
              trailing={`Actualizado ${ago(ticket.updatedAt)}`}
              accessibilityLabel={clientTicketLabel(ticket)}
              onPress={() => router.push(`/ticket/${ticket.id}`)}
            />
          );
        })}
        {!items.length && !first.loading && !first.error ? (
          <Empty
            icon={<Inbox size={26} color={colors.brand} />}
            title={filter.empty}
            text={
              queue === 'open' || queue === 'all' ? 'Cuando necesites ayuda, crea un ticket y síguelo aquí.' : undefined
            }
            action={
              queue === 'open' || queue === 'all' ? (
                <Button label="Nuevo ticket" variant="secondary" onPress={() => router.push('/nuevo')} />
              ) : undefined
            }
          />
        ) : null}
        {cursor ? (
          <Button
            label={loadingMore ? 'Cargando' : 'Ver más antiguos'}
            variant="secondary"
            busy={loadingMore}
            onPress={() => void loadMore()}
          />
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -20, flexGrow: 0 },
  chips: { gap: 8, paddingHorizontal: 20 },
  list: { gap: 10 },
});
