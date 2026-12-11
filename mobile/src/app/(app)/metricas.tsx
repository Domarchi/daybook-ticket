import { BarChart3 } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { WorkspaceGate, agentMetricsSchema, useLoad, useWorkspace, type AgentMetric, type WorkspaceData } from '@/data';
import { canManage, ROLE_LABELS } from '@/features/people/model';
import { PERIODS, hours, percent, periodFrom } from '@/features/reports/format';
import { longDate } from '@/format/time';
import { space, useTheme } from '@/theme';
import { Avatar, Card, Chip, Empty, Header, Notice, Screen, Txt } from '@/ui';

export default function Metrics() {
  return <WorkspaceGate>{data => <MetricsScreen data={data} />}</WorkspaceGate>;
}

/** The web's «Métricas del equipo», for administrators: each person's replies, solutions and deadlines. */
function MetricsScreen({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const [length, setLength] = useState<number>(30);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const load = useCallback(async () => {
    const query = new URLSearchParams({ from: periodFrom(length), ...(companyId ? { companyId } : {}) });
    return (await request(`/api/metrics/agents?${query.toString()}`, { schema: agentMetricsSchema })).data;
  }, [request, length, companyId]);
  const metrics = useLoad(load);

  if (!canManage(data.viewer.role))
    return (
      <Screen top={<Header title="Métricas del equipo" />}>
        <Notice text="Las métricas del equipo son para administradores." />
      </Screen>
    );

  const agents = metrics.data?.agents ?? [];
  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title="Métricas del equipo" />}
      onRefresh={metrics.reload}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.row}
      >
        {PERIODS.map(period => (
          <Chip
            key={period.days}
            label={period.label}
            selected={length === period.days}
            onPress={() => setLength(period.days)}
          />
        ))}
      </ScrollView>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.row}
      >
        <Chip label="Todas las empresas" selected={companyId === null} onPress={() => setCompanyId(null)} />
        {data.companies.map(company => (
          <Chip
            key={company.id}
            label={company.name}
            selected={companyId === company.id}
            onPress={() => setCompanyId(company.id)}
          />
        ))}
      </ScrollView>
      {metrics.data ? (
        <Txt variant="meta" color="textMuted">
          Del {longDate(metrics.data.period.from)} al {longDate(metrics.data.period.to)}.
        </Txt>
      ) : null}
      {metrics.error && !metrics.data ? <Notice text={metrics.error} /> : null}
      {agents.map(agent => (
        <AgentCard key={agent.memberId} agent={agent} />
      ))}
      {metrics.data && !agents.length ? (
        <Empty icon={<BarChart3 size={26} color={colors.brand} />} title="Sin actividad del equipo en este período" />
      ) : null}
    </Screen>
  );
}

function AgentCard({ agent }: { agent: AgentMetric }) {
  const role = ROLE_LABELS[agent.role as keyof typeof ROLE_LABELS] ?? agent.role;
  const rows: [string, string][] = [
    ['En proceso ahora', String(agent.currentOpen)],
    ['Respuestas al cliente', String(agent.publicReplies)],
    ['Primera respuesta (promedio)', hours(agent.averageFirstResponseHours)],
    ['Tickets solucionados', String(agent.resolutions)],
    ['Tiempo hasta solucionar (promedio)', hours(agent.averageResolutionHours)],
    [
      'Dentro del plazo',
      `${percent(agent.slaCompliancePercent)}${agent.slaMet + agent.slaBreached ? ` (${agent.slaMet} de ${agent.slaMet + agent.slaBreached})` : ''}`,
    ],
  ];
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Avatar name={agent.name} size={40} />
        <View style={styles.fill}>
          <Txt weight="semibold">{agent.name}</Txt>
          <Txt variant="meta" color="textMuted">
            {role}
            {agent.status !== 'active' ? ' · sin acceso' : ''}
          </Txt>
        </View>
      </View>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.line} accessible accessibilityLabel={`${label}: ${value}`}>
          <Txt variant="meta" color="textMuted" style={styles.fill}>
            {label}
          </Txt>
          <Txt variant="meta" weight="semibold">
            {value}
          </Txt>
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bleed: { marginHorizontal: -20, flexGrow: 0 },
  row: { gap: 8, paddingHorizontal: 20 },
  card: { gap: space[2], padding: space[4] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[3], marginBottom: space[1] },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: space[2] },
});
