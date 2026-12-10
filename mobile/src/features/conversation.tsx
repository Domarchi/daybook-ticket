import { Paperclip } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import type { Message } from '@/data';
import { parseMarkdown } from '@/format/markdown';
import { clock, dayLabel } from '@/format/time';
import { fonts, radius, space, useTheme, type ColorName } from '@/theme';
import { Avatar, Txt } from '@/ui';

import { AttachmentImage, isPicture } from './attachment-image';

/** Messages of a ticket, oldest first, grouped by day. The person's own messages sit on the right. */
export function Conversation({ messages, viewerId }: { messages: Message[]; viewerId: string }) {
  return (
    <View style={styles.list}>
      {messages.map((message, index) => {
        const day = dayLabel(message.createdAt);
        const previous = messages[index - 1];
        const showDay = !previous || dayLabel(previous.createdAt) !== day;
        return (
          <View key={message.id} style={styles.item}>
            {showDay ? (
              <Txt variant="meta" color="textMuted" style={styles.day}>
                {day}
              </Txt>
            ) : null}
            <Bubble message={message} mine={message.authorMemberId === viewerId} />
          </View>
        );
      })}
    </View>
  );
}

/** The text of a message. Messages written with formatting show it; the rest are shown exactly as typed. */
function Body({ message, ink }: { message: Message; ink: ColorName }) {
  if (message.bodyFormat !== 'markdown')
    return (
      <Txt color={ink} selectable>
        {message.body}
      </Txt>
    );
  return (
    <View style={styles.blocks}>
      {parseMarkdown(message.body).map((block, index) => (
        <View
          key={index}
          style={block.kind === 'bullet' ? styles.bullet : block.kind === 'quote' ? styles.quote : undefined}
        >
          {block.marker ? <Txt color={ink}>{block.marker}</Txt> : null}
          <Txt
            color={ink}
            selectable
            style={styles.blockText}
            weight={block.kind === 'heading' ? 'semibold' : 'regular'}
          >
            {block.spans.map((span, at) => (
              <Txt
                key={at}
                color={ink}
                style={[
                  span.bold && { fontFamily: fonts.semibold },
                  span.code && { fontFamily: fonts.mono },
                  span.italic && styles.italic,
                ]}
              >
                {span.text}
              </Txt>
            ))}
          </Txt>
        </View>
      ))}
    </View>
  );
}

function Bubble({ message, mine }: { message: Message; mine: boolean }) {
  const { colors } = useTheme();
  const note = message.kind === 'note';
  const ink = mine && !note ? 'actionText' : 'text';
  const bubble = (
    <View
      accessible
      accessibilityLabel={`${mine ? 'Tú' : message.author}${note ? ', nota interna' : ''}, ${clock(message.createdAt)}: ${message.body}`}
      style={[
        styles.bubble,
        note
          ? [styles.note, { backgroundColor: colors.brandSoft, borderColor: colors.brand }]
          : mine
            ? [styles.mine, { backgroundColor: colors.action }]
            : [styles.theirs, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderSubtle }],
      ]}
    >
      {note ? (
        <Txt variant="caption" weight="semibold" color="brand">
          Nota interna · solo el equipo
        </Txt>
      ) : mine ? null : (
        <Txt variant="caption" weight="semibold" color="brand">
          {message.author}
        </Txt>
      )}
      <Body message={message} ink={ink} />
      {message.attachments.map(file =>
        isPicture(file) ? (
          <AttachmentImage key={file.id} file={file} />
        ) : (
          <View key={file.id} style={[styles.file, { borderColor: mine && !note ? colors.actionText : colors.border }]}>
            <Paperclip size={16} color={colors[ink]} />
            <Txt variant="meta" color={ink} numberOfLines={1} style={styles.fileName}>
              {file.name}
            </Txt>
          </View>
        ),
      )}
      <Txt variant="caption" color={mine && !note ? 'actionText' : 'textMuted'} style={styles.time}>
        {clock(message.createdAt)}
      </Txt>
    </View>
  );
  if (mine || note) return bubble;
  // The other person's initials beside their message, so a long thread shows at a glance who said what.
  return (
    <View style={styles.theirsRow}>
      <Avatar name={message.author} size={28} />
      {bubble}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[3] },
  item: { gap: space[3] },
  day: { alignSelf: 'center' },
  bubble: { maxWidth: '86%', gap: 6, paddingVertical: space[3], paddingHorizontal: 14, borderRadius: radius.card },
  mine: { alignSelf: 'flex-end', borderBottomRightRadius: radius.small },
  theirs: { flexShrink: 1, maxWidth: '100%', borderWidth: 1, borderBottomLeftRadius: radius.small },
  theirsRow: { maxWidth: '94%', alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'flex-end', gap: space[2] },
  note: { alignSelf: 'stretch', maxWidth: '100%', borderWidth: 1, borderStyle: 'dashed' },
  file: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingVertical: 6,
    paddingHorizontal: space[2],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  fileName: { flexShrink: 1 },
  time: { alignSelf: 'flex-end', opacity: 0.8 },
  blocks: { gap: 6 },
  bullet: { flexDirection: 'row', gap: space[2] },
  quote: { paddingLeft: space[3], opacity: 0.8 },
  blockText: { flexShrink: 1 },
  italic: { fontStyle: 'italic' },
});
