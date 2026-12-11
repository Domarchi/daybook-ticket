import { useRouter } from 'expo-router';
import { Activity, BarChart3, ChevronRight, PackageCheck } from 'lucide-react-native';
import { useCallback, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  REQUIREMENTS,
  STAGE_LABELS,
  WorkspaceGate,
  fulfillmentListSchema,
  ticketNumber,
  useLoad,
  useWorkspace,
  type FulfillmentItem,
  type WorkspaceData,
} from '@/data';
import { canManage } from '@/features/people/model';
import { days } from '@/features/reports/format';
import { longDate } from '@/format/time';
import { radius, space, useTheme } from '@/theme';
import { Badge, Bars, Card, Chip, Empty, Figure, Notice, PageTitle, Screen, SectionLabel, Txt } from '@/ui';

/** The web's «Requerimientos» filters (lib/fulfillment.ts `FULFILLMENT_LIST_FILTERS`). */
const FILTERS = [
  { id: 'active', label: 'Abiertos' },
  { id: 'requested', label: 'Solicitados' },
  { id: 'in_progress', label: 'En gestión' },
  { id: 'ready', label: 'Listos' },
  { id: 'overdue', label: 'Atrasados' },
  { id: 'closed', label: 'Cerrados' },
  { id: 'all', label: 'Todos' },
] as const;
type Filter = (typeof FILTERS)[number]['id'];

export default function Summary() {
  return <WorkspaceGate>{data => <SummaryScreen data={data} />}</WorkspaceGate>;
}

/** The workspace at a glance (the web's «Resumen») and the requirements being followed. */
function SummaryScreen({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { request, revision, refresh } = useWorkspace();
  const [filter, setFilter] = useState<Filter>('active');
  const load = useCallback(
    async () => (await request(`/api/fulfillments?filter=${filter}`, { schema: fulfillmentListSchema })).data,
    [request, filter],
  );
  const fulfillments = useLoad(load, revision);
  const counts = data.ticketCounts;
  const finished = counts.resolved + counts.closed;
  const finishedPercent = counts.all ? Math.round((finished / counts.all) * 100) : 0;
  const departments = [
    ...new Set([...data.settings.departments, ...(data.ticketDepartments ?? []).map(item => item.department)]),
  ].map(label => ({ label, count: data.ticketDepartments?.find(item => item.department === label)?.total ?? 0 }));
  const summary = fulfillments.data?.summary;
  const reports = Boolean(data.evolution?.features?.knowledge);

  return (
    <Screen onRefresh={async () => void (await Promise.all([refresh(), fulfillments.reload()]))}>
      <PageTitle title="Resumen" subtitle="Cómo va la atención en este espacio." />
      <View style={styles.figures}>
        <Figure value={String(counts.active)} label="activos" />
        <Figure value={String(counts.unassigned)} label="sin asignar" />
        <Figure value={String(counts.overdue)} label="vencidos" tone={counts.overdue ? 'danger' : undefined} />
      </View>
      <Card style={styles.card}>
        <View style={styles.head}>
          <Txt weight="semibold" style={styles.fill}>
            Balance de atención
          </Txt>
          <Txt variant="title" weight="bold" color="success">
            {finishedPercent}%
          </Txt>
        </View>
        <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
          <View style={[styles.progress, { width: `${finishedPercent}%`, backgroundColor: colors.success }]} />
        </View>
        <Txt variant="meta" color="textMuted">
          {finished} de {counts.all} tickets terminados: {counts.resolved} solucionados y {counts.closed} cerrados.
        </Txt>
      </Card>

      <View style={styles.group}>
        <SectionLabel label="Requerimientos" count={fulfillments.data?.counts.active} />
        {summary ? (
          <View style={styles.figures}>
            <Figure value={String(summary.delivered)} label="entregados" tone="success" />
            <Figure value={days(summary.averageDeliveryDays)} label="en promedio hasta la entrega" />
            <Figure
              value={summary.overduePercent === null ? '—' : `${summary.overduePercent}%`}
              label="de los abiertos atrasados"
              tone={summary.overduePercent ? 'danger' : undefined}
            />
          </View>
        ) : null}
        {summary?.topDelayReasons.length ? (
          <Txt variant="meta" color="textMuted">
            Retrasos más comunes: {summary.topDelayReasons.map(item => `${item.label} (${item.count})`).join(', ')}.
          </Txt>
        ) : null}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.bleed}
          contentContainerStyle={styles.row}
        >
          {FILTERS.map(item => {
            const count = fulfillments.data?.counts[item.id];
            return (
              <Chip
                key={item.id}
                label={count === undefined ? item.label : `${item.label} ${count}`}
                selected={filter === item.id}
                onPress={() => setFilter(item.id)}
              />
            );
          })}
        </ScrollView>
        {fulfillments.error && !fulfillments.data ? <Notice text={fulfillments.error} /> : null}
        {(fulfillments.data?.items ?? []).map(item => (
          <RequirementRow key={item.ticketId} item={item} onPress={() => router.push(`/atender/${item.ticketId}`)} />
        ))}
        {fulfillments.data && !fulfillments.data.items.length ? (
          <Empty icon={<PackageCheck size={26} color={colors.brand} />} title="No hay requerimientos aquí" />
        ) : null}
      </View>

      <View style={styles.group}>
        <SectionLabel label="Por departamento" />
        <Card style={styles.card}>
          <Bars rows={departments} empty="Aún no hay tickets." />
        </Card>
      </View>

      {canManage(data.viewer.role) || reports ? (
        <View style={styles.group}>
          <SectionLabel label="Más detalle" />
          {canManage(data.viewer.role) ? (
            <LinkRow
              icon={<BarChart3 size={20} color={colors.brand} />}
              title="Métricas del equipo"
              detail="Respuestas, soluciones y plazos por persona"
              onPress={() => router.push('/metricas')}
            />
          ) : null}
          {reports ? (
            <LinkRow
              icon={<Activity size={20} color={colors.brand} />}
              title="Informes por empresa"
              detail="Carga, plazos y tipos de problema de cada cliente"
              onPress={() => router.push('/informes')}
            />
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

function RequirementRow({ item, onPress }: { item: FulfillmentItem; onPress: () => void }) {
  const { colors } = useTheme();
  const kind = REQUIREMENTS.find(entry => entry.id === item.requirement)?.label;
  const stage = STAGE_LABELS[item.stage];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Ticket ${ticketNumber(item.ticketId).slice(1)}: ${item.subject}. ${item.requesterName}. ${stage}${item.overdue ? ', atrasado' : ''}.`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.item,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
      ]}
    >
      <View style={styles.fill}>
        <Txt variant="caption" weight="mono" color="textMuted">
          {ticketNumber(item.ticketId)}
          {kind ? ` · ${kind.toUpperCase()}` : ''}
        </Txt>
        <Txt weight="semibold" numberOfLines={2}>
          {item.subject}
        </Txt>
        <Txt variant="meta" color="textMuted" numberOfLines={1}>
          {item.requesterName}
          {item.expectedOn ? ` · para el ${longDate(item.expectedOn)}` : ''}
        </Txt>
        <View style={styles.badges}>
          <Badge
            label={stage}
            tone={item.stage === 'delivered' ? 'success' : item.stage === 'cancelled' ? 'neutral' : 'info'}
          />
          {item.overdue ? <Badge label="Atrasado" tone="danger" /> : null}
        </View>
      </View>
      <ChevronRight size={20} color={colors.textMuted} />
    </Pressable>
  );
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
        styles.item,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
      ]}
    >
      <View style={[styles.icon, { backgroundColor: colors.brandSoft }]}>{icon}</View>
      <View style={styles.fill}>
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
  fill: { flex: 1 },
  figures: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  card: { gap: space[3], padding: space[4] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  track: { height: 10, borderRadius: radius.pill, overflow: 'hidden' },
  progress: { height: 10, borderRadius: radius.pill },
  group: { gap: space[2] },
  bleed: { marginHorizontal: -20, flexGrow: 0 },
  row: { gap: 8, paddingHorizontal: 20 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    borderWidth: 1,
    borderRadius: radius.card,
  },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
