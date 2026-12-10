import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { radius, space, useTheme } from '@/theme';

import { TONES, type BadgeTone } from './badge';

import { Txt } from './txt';

export type TicketStubProps = {
  /** Ticket number as shown, e.g. `#0042`. */
  number: string;
  title: string;
  /** Requester and company on the desk; omitted in the client's own list. */
  subtitle?: string;
  /** State or priority badge. */
  badge: ReactNode;
  /** Last activity or due time, already in words. */
  trailing?: string;
  /** Marks the trailing text as urgent (a deadline about to pass). */
  urgent?: boolean;
  /** Tints the tear-off side with the colour of the state, so a list reads at a glance. The badge still says it. */
  tone?: BadgeTone;
  /** Full sentence for screen readers: number, title and state. */
  accessibilityLabel: string;
  onPress?: () => void;
};

const DASHES = Array.from({ length: 28 }, (_, index) => index);

/**
 * A ticket in a list, drawn like the family's perforated stub: the number on the tear-off side, the request on the
 * other. The perforation is a column of dashes so it looks the same on Android and iPhone.
 */
export function TicketStub({
  number,
  title,
  subtitle,
  badge,
  trailing,
  urgent = false,
  tone = 'neutral',
  accessibilityLabel,
  onPress,
}: TicketStubProps) {
  const { colors } = useTheme();
  const { ink, fill } = TONES[tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
      ]}
    >
      <View style={[styles.number, { backgroundColor: colors[fill] }]}>
        <Txt variant="meta" weight="mono" color={tone === 'neutral' ? 'textMuted' : ink}>
          {number}
        </Txt>
      </View>
      <View style={styles.perforation} pointerEvents="none">
        <View style={styles.dashes}>
          {DASHES.map(index => (
            <View key={index} style={[styles.dash, { backgroundColor: colors.border }]} />
          ))}
        </View>
      </View>
      <View style={styles.body}>
        <Txt weight="semibold" numberOfLines={3}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt variant="meta" color="textMuted" numberOfLines={1}>
            {subtitle}
          </Txt>
        ) : null}
        <View style={styles.footer}>
          {badge}
          {trailing ? (
            <Txt
              variant="meta"
              weight={urgent ? 'semibold' : 'regular'}
              color={urgent ? 'danger' : 'textMuted'}
              style={styles.trailing}
            >
              {trailing}
            </Txt>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 88,
    flexDirection: 'row',
    alignItems: 'stretch',
    borderWidth: 1,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  number: { width: 64, alignItems: 'center', justifyContent: 'center' },
  // The dashes are taken out of the layout so they never decide the card's height: they are clipped to it.
  perforation: { width: 2 },
  dashes: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 2, gap: 4, overflow: 'hidden' },
  dash: { width: 2, height: 6, borderRadius: 1 },
  body: { flex: 1, gap: 6, paddingVertical: 14, paddingLeft: space[4], paddingRight: 14 },
  // Wraps instead of cutting the text when the phone is narrow or the system font is large.
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space[2],
    rowGap: 4,
    marginTop: 2,
  },
  trailing: { textAlign: 'right' },
});
