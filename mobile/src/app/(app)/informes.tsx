import { Activity } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { WorkspaceGate, companyReportSchema, useLoad, useWorkspace, type WorkspaceData } from '@/data';
import { PERIODS, percent, periodFrom } from '@/features/reports/format';
import { longDate } from '@/format/time';
import { space, useTheme } from '@/theme';
import { Bars, Card, Chip, Empty, Figure, Header, Notice, Screen, SectionLabel, Txt } from '@/ui';

export default function Reports() {
  return <WorkspaceGate>{data => <ReportsScreen data={data} />}</WorkspaceGate>;
}

/** The web's «Informes por empresa»: one client's load, deadlines and kinds of problem over a period. */
function ReportsScreen({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const [companyId, setCompanyId] = useState<string | null>(data.companies[0]?.id ?? null);
  const [length, setLength] = useState<number>(30);
  const load = useCallback(async () => {
    if (!companyId) return null;
    const query = new URLSearchParams({ from: periodFrom(length), companyId });
    return (await request(`/api/reports/company?${query.toString()}`, { schema: companyReportSchema })).data;
  }, [request, companyId, length]);
  const report = useLoad(load);
  const report_ = report.data;
  const summary = report_?.summary;

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title="Informes por empresa" />}
      onRefresh={report.reload}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.row}
      >
        {data.companies.map(company => (
          <Chip
            key={company.id}
            label={company.name}
            selected={companyId === company.id}
            onPress={() => setCompanyId(company.id)}
          />
        ))}
      </ScrollView>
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
      {!data.companies.length ? (
        <Empty icon={<Activity size={26} color={colors.brand} />} title="Aún no hay empresas" />
      ) : null}
      {report.error && !report_ ? <Notice text={report.error} /> : null}
      {report_ && summary ? (
        <>
          <Txt variant="meta" color="textMuted">
            {report_.companyName}, del {longDate(report_.period.from)} al {longDate(report_.period.to)}.
          </Txt>
          <View style={styles.figures}>
            <Figure value={String(summary.created)} label="tickets nuevos" />
            <Figure value={String(summary.resolutions)} label="solucionados" tone="success" />
            <Figure value={percent(summary.slaCompliancePercent)} label="dentro del plazo" />
          </View>
          <View style={styles.figures}>
            {'currentUnassigned' in summary && summary.currentUnassigned !== undefined ? (
              <>
                <Figure value={String(summary.currentUnassigned)} label="sin asignar ahora" />
                <Figure value={String(summary.currentInProgress ?? 0)} label="en proceso ahora" />
              </>
            ) : (
              <Figure value={String(summary.currentOpen ?? 0)} label="abiertos ahora" />
            )}
            <Figure
              value={String(summary.currentOverdue)}
              label="vencidos ahora"
              tone={summary.currentOverdue ? 'danger' : undefined}
            />
          </View>
          <View style={styles.group}>
            <SectionLabel label="Por tipo de problema" />
            <Card style={styles.card}>
              <Bars rows={report_.byType} />
            </Card>
          </View>
          <View style={styles.group}>
            <SectionLabel label="Por equipo" />
            <Card style={styles.card}>
              <Bars rows={report_.byAsset} />
            </Card>
          </View>
          {report_.coverageNotes.length ? (
            <View style={styles.group}>
              <SectionLabel label="Notas" />
              {report_.coverageNotes.map(note => (
                <Txt key={note} variant="meta" color="textMuted">
                  · {note}
                </Txt>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -20, flexGrow: 0 },
  row: { gap: 8, paddingHorizontal: 20 },
  figures: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  group: { gap: space[2] },
  card: { padding: space[4] },
});
