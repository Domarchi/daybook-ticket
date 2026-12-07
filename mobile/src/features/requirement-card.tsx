import { Pressable, StyleSheet, View } from 'react-native';

import { STAGE_LABELS, TRACK_STAGES, ticketNumber, type OwnFulfillment } from '@/data';
import { longDate } from '@/format/time';
import { radius, space, useTheme } from '@/theme';
import { Badge, Steps, Txt } from '@/ui';

const SHORT = ['Solicitado', 'En gestión', 'Listo', 'Entregado'] as const;

/** A requirement the person asked for, followed like a parcel: where it is and when it is expected. */
export function RequirementCard({ item, onPress }: { item: OwnFulfillment; onPress: () => void }) {
  const { colors } = useTheme();
  const cancelled = item.stage === 'cancelled';
  const current = cancelled ? -1 : TRACK_STAGES.indexOf(item.stage as (typeof TRACK_STAGES)[number]);
  const when = item.expectedOn
    ? `${item.overdue ? 'Atrasado: estaba para el' : 'Comprometido para el'} ${longDate(item.expectedOn)}`
    : 'Aún sin fecha comprometida';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Requerimiento ${ticketNumber(item.ticketId).slice(1)}: ${item.subject}. ${STAGE_LABELS[item.stage]}. ${when}.`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
      ]}
    >
      <View style={styles.top}>
        <View style={styles.title}>
          <Txt weight="semibold">{item.subject}</Txt>
          <Txt
            variant="meta"
            weight={item.overdue ? 'semibold' : 'regular'}
            color={item.overdue ? 'danger' : 'textMuted'}
          >
            {when}
          </Txt>
        </View>
        <Badge
          label={STAGE_LABELS[item.stage]}
          tone={cancelled ? 'neutral' : item.stage === 'ready' || item.stage === 'delivered' ? 'success' : 'info'}
        />
      </View>
      {cancelled ? null : <Steps labels={SHORT} current={current} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { gap: space[3], padding: space[4], borderWidth: 1, borderRadius: radius.card },
  top: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space[2],
    flexWrap: 'wrap',
  },
  title: { flexShrink: 1, gap: 2, minWidth: 160 },
});
