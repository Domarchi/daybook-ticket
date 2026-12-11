import { useRouter } from 'expo-router';
import { Bell, Inbox, Plus, Search, SlidersHorizontal } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import {
  PRIORITY_LABELS,
  PRIORITY_TONES,
  WorkspaceGate,
  isOpen,
  staffStatus,
  ticketNumber,
  ticketPageSchema,
  useLoad,
  useWorkspace,
  type Ticket,
  type WorkspaceData,
} from '@/data';
import {
  InboxFiltersSheet,
  NO_FILTERS,
  activeFilters,
  filterParams,
  type InboxFilters,
} from '@/features/inbox-filters';
import { ago, due } from '@/format/time';
import { brand, fonts, radius, space, useTheme } from '@/theme';
import {
  Badge,
  BrandLockup,
  Button,
  Chip,
  Empty,
  Hero,
  HeroButton,
  IconButton,
  Notice,
  Screen,
  Stat,
  TicketStub,
  Txt,
} from '@/ui';

const QUEUES = [
  { queue: 'unassigned', label: 'Sin asignar', count: 'unassigned' },
  { queue: 'inprogress', label: 'En proceso', count: 'inProgress' },
  { queue: 'mine', label: 'Míos', count: 'mine' },
  { queue: 'overdue', label: 'Vencidos', count: 'overdue' },
  { queue: 'resolved', label: 'Solucionados', count: 'resolved' },
  { queue: 'all', label: 'Todos', count: 'all' },
] as const;
type Queue = (typeof QUEUES)[number]['queue'];

export default function StaffInbox() {
  return <WorkspaceGate>{data => <InboxScreen data={data} />}</WorkspaceGate>;
}

/** The team's inbox: what nobody has taken yet comes first, and anything can be found by text. */
function InboxScreen({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { request, revision, offline } = useWorkspace();
  const [queue, setQueue] = useState<Queue>('unassigned');
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<InboxFilters>(NO_FILTERS);
  const [filtering, setFiltering] = useState(false);
  const filterCount = activeFilters(filters);
  const [more, setMore] = useState<{ key: string; items: Ticket[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // The search waits for a pause in typing, so each letter is not a request.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(timer);
  }, [text]);

  // Searching looks in every ticket; the chips apply when there is no text.
  const params = `${query ? `queue=all&q=${encodeURIComponent(query)}` : `queue=${queue}`}${filterParams(filters)}`;
  const loadFirst = useCallback(
    async () => (await request(`/api/tickets/search?${params}&limit=30`, { schema: ticketPageSchema })).data,
    [request, params],
  );
  const first = useLoad(loadFirst, revision);
  const extra = more?.key === params ? more : null;
  const items = [...(first.data?.items ?? []), ...(extra?.items ?? [])];
  const cursor = extra ? extra.cursor : (first.data?.nextCursor ?? null);
  const companies = new Map(data.companies.map(company => [company.id, company.name]));
  const counts = data.ticketCounts;
  const unread = data.alertsPage.unreadCount;

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = (
        await request(`/api/tickets/search?${params}&limit=30&cursor=${encodeURIComponent(cursor)}`, {
          schema: ticketPageSchema,
        })
      ).data;
      if (page)
        setMore({ key: params, items: [...(extra?.items ?? []), ...page.items], cursor: page.nextCursor ?? null });
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <Screen onRefresh={first.reload}>
      <Hero>
        <View style={styles.top}>
          <BrandLockup markSize={32} onDark />
          <IconButton label={unread ? `Avisos: ${unread} sin leer` : 'Avisos'} onPress={() => router.push('/avisos')}>
            <Bell size={22} color={brand.cream} />
            {unread ? (
              <View style={[styles.dot, { backgroundColor: brand.gold, borderColor: brand.graphite }]}>
                <Txt variant="caption" weight="bold" style={{ color: brand.graphite }}>
                  {unread > 9 ? '9+' : unread}
                </Txt>
              </View>
            ) : null}
          </IconButton>
        </View>
        <View style={styles.heading}>
          <Txt variant="title" weight="bold" accessibilityRole="header" style={{ color: brand.cream }}>
            Hola, {data.viewer.name.split(/\s+/)[0]}.
          </Txt>
          <Txt variant="meta" style={{ color: brand.creamMuted }}>
            {counts.unassigned
              ? `${counts.unassigned === 1 ? 'Hay 1 ticket' : `Hay ${counts.unassigned} tickets`} esperando a alguien.`
              : 'Nadie está esperando: todo tiene responsable.'}
          </Txt>
        </View>
        <View style={styles.stats}>
          <Stat value={counts.unassigned} label="sin asignar" accent />
          <Stat value={counts.mine} label={counts.mine === 1 ? 'mío' : 'míos'} />
          <Stat value={counts.overdue} label={counts.overdue === 1 ? 'vencido' : 'vencidos'} />
        </View>
        <HeroButton
          label="Nuevo ticket"
          icon={<Plus size={20} color={brand.graphite} />}
          onPress={() => router.push('/nuevo')}
        />
      </Hero>
      {offline ? <Notice tone="info" text="Sin conexión con Daybook. Lo que ves puede no estar al día." /> : null}
      <View style={styles.searchRow}>
        <View style={[styles.search, styles.fill, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Search size={20} color={colors.textMuted} />
          <TextInput
            accessibilityLabel="Buscar tickets"
            testID="campo-buscar"
            value={text}
            onChangeText={setText}
            placeholder="Buscar por asunto, persona o número"
            placeholderTextColor={colors.textMuted}
            returnKeyType="search"
            autoCorrect={false}
            maxFontSizeMultiplier={2}
            style={[styles.searchInput, { color: colors.text }]}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={filterCount ? `Filtros: ${filterCount} activos` : 'Filtros'}
          onPress={() => setFiltering(true)}
          style={[
            styles.filterButton,
            {
              backgroundColor: filterCount ? colors.action : colors.surface,
              borderColor: filterCount ? colors.action : colors.border,
            },
          ]}
        >
          <SlidersHorizontal size={20} color={filterCount ? colors.actionText : colors.text} />
          {filterCount ? (
            <Txt variant="caption" weight="bold" color="actionText">
              {filterCount}
            </Txt>
          ) : null}
        </Pressable>
      </View>
      {filtering ? (
        <InboxFiltersSheet
          visible
          data={data}
          value={filters}
          onChange={setFilters}
          onClose={() => setFiltering(false)}
        />
      ) : null}
      {query ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.bleed}
          contentContainerStyle={styles.chips}
        >
          {QUEUES.map(item => (
            <Chip
              key={item.queue}
              label={`${item.label} ${data.ticketCounts[item.count]}`}
              selected={item.queue === queue}
              onPress={() => setQueue(item.queue)}
            />
          ))}
        </ScrollView>
      )}
      {first.error && !first.data ? <Notice text={first.error} /> : null}
      <View style={styles.list}>
        {items.map(ticket => (
          <InboxTicket
            key={ticket.id}
            ticket={ticket}
            company={ticket.customerCompanyId ? companies.get(ticket.customerCompanyId) : undefined}
            showStatus={Boolean(query) || !['unassigned', 'inprogress'].includes(queue)}
            onPress={() => router.push(`/atender/${ticket.id}`)}
          />
        ))}
        {!items.length && !first.loading && !first.error ? (
          <Empty
            icon={<Inbox size={26} color={colors.brand} />}
            title={query || filterCount ? 'Ningún ticket coincide' : 'No hay tickets aquí'}
            text={
              query
                ? 'Prueba con otras palabras o con el número del ticket.'
                : filterCount
                  ? 'Prueba quitando algún filtro.'
                  : undefined
            }
            action={
              filterCount ? (
                <Button label="Quitar filtros" variant="secondary" onPress={() => setFilters(NO_FILTERS)} />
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

function InboxTicket({
  ticket,
  company,
  showStatus,
  onPress,
}: {
  ticket: Ticket;
  company?: string;
  showStatus: boolean;
  onPress: () => void;
}) {
  const status = staffStatus(ticket);
  const deadline = isOpen(ticket) && ticket.dueAt ? due(ticket.dueAt) : null;
  const trailing = deadline?.text ?? `Actualizado ${ago(ticket.updatedAt)}`;
  const priority = PRIORITY_LABELS[ticket.priority];
  const notable = ticket.priority === 'high' || ticket.priority === 'urgent';
  return (
    <TicketStub
      number={ticketNumber(ticket.id)}
      title={ticket.subject}
      subtitle={[ticket.requesterName, company].filter(Boolean).join(' · ')}
      badge={
        <View style={styles.badges}>
          {showStatus ? <Badge label={status.label} tone={status.tone} /> : null}
          {!showStatus || notable ? <Badge label={priority} tone={PRIORITY_TONES[ticket.priority]} /> : null}
        </View>
      }
      tone={notable ? PRIORITY_TONES[ticket.priority] : status.tone}
      trailing={trailing}
      urgent={deadline?.urgent}
      accessibilityLabel={`Ticket ${ticketNumber(ticket.id).slice(1)}: ${ticket.subject}. ${ticket.requesterName}. ${status.label}, prioridad ${priority.toLowerCase()}. ${trailing}.`}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  search: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginRight: -8 },
  dot: {
    position: 'absolute',
    top: 4,
    right: 2,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: { flexDirection: 'row', gap: space[2] },
  fill: { flex: 1 },
  filterButton: {
    minWidth: 48,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  searchInput: { flex: 1, minHeight: 46, fontFamily: fonts.regular, fontSize: 16 },
  bleed: { marginHorizontal: -20, flexGrow: 0 },
  chips: { gap: 8, paddingHorizontal: 20 },
  list: { gap: 10 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  heading: { gap: 4 },
  stats: { flexDirection: 'row', gap: space[3] },
});
