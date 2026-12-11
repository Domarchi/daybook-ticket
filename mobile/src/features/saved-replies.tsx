import { Search } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import type { SavedReply } from '@/data';
import { fonts, radius, space, useTheme } from '@/theme';
import { Sheet, Txt } from '@/ui';

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Replies whose title, category or text contain what was typed, accents and case aside (like the web picker). */
export function filterReplies(replies: SavedReply[], query: string): SavedReply[] {
  const needle = fold(query.trim());
  if (!needle) return replies;
  return replies.filter(reply => fold(`${reply.title} ${reply.category ?? ''} ${reply.body}`).includes(needle));
}

/** The team's saved replies: choosing one puts its text in the reply, to adapt before sending. */
export function SavedRepliesPicker({
  visible,
  replies,
  onInsert,
  onClose,
}: {
  visible: boolean;
  replies: SavedReply[];
  onInsert: (body: string) => void;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const shown = filterReplies(replies, query);
  return (
    <Sheet visible={visible} title="Respuestas guardadas" onClose={onClose}>
      <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Search size={20} color={colors.textMuted} />
        <TextInput
          accessibilityLabel="Buscar respuestas guardadas"
          value={query}
          onChangeText={setQuery}
          placeholder="Buscar título, categoría o texto"
          placeholderTextColor={colors.textMuted}
          autoCorrect={false}
          maxFontSizeMultiplier={2}
          style={[styles.input, { color: colors.text }]}
        />
      </View>
      {shown.map(reply => (
        <Pressable
          key={reply.id}
          accessibilityRole="button"
          accessibilityLabel={`Insertar «${reply.title}»`}
          onPress={() => {
            onInsert(reply.body);
            setQuery('');
          }}
          style={({ pressed }) => [
            styles.reply,
            { borderColor: colors.borderSubtle, backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised },
          ]}
        >
          <View style={styles.head}>
            <Txt weight="semibold" style={styles.fill}>
              {reply.title}
            </Txt>
            {reply.category ? (
              <Txt variant="caption" color="textMuted">
                {reply.category}
              </Txt>
            ) : null}
          </View>
          <Txt variant="meta" color="textMuted" numberOfLines={3}>
            {reply.body}
          </Txt>
        </Pressable>
      ))}
      {!shown.length ? (
        <Txt color="textMuted">
          {replies.length
            ? 'Ninguna respuesta coincide.'
            : 'Aún no hay respuestas guardadas. Un administrador puede crearlas en la web, en Ajustes.'}
        </Txt>
      ) : null}
    </Sheet>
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
  input: { flex: 1, minHeight: 46, fontFamily: fonts.regular, fontSize: 16 },
  reply: { gap: 4, padding: space[3], borderWidth: 1, borderRadius: radius.card },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: space[2] },
  fill: { flex: 1 },
});
