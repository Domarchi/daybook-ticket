import { BookOpen, ChevronDown, ChevronUp, Search } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { WorkspaceGate, type WorkspaceData } from '@/data';
import { parseMarkdown } from '@/format/markdown';
import { fonts, radius, space, useTheme } from '@/theme';
import { Empty, Header, Screen, Txt } from '@/ui';

type Article = NonNullable<WorkspaceData['articles']>[number];

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Articles whose title, category or text contain every word typed, accents and case aside. */
export function findArticles(articles: Article[], query: string): Article[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return articles.filter(article =>
    words.every(word => fold(`${article.title} ${article.category} ${article.body}`).includes(word)),
  );
}

export default function Help() {
  return <WorkspaceGate>{data => <HelpScreen articles={data.articles ?? []} />}</WorkspaceGate>;
}

/** The client portal's «Centro de ayuda»: the published answers, searchable, each one opening in place. */
function HelpScreen({ articles }: { articles: Article[] }) {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const shown = findArticles(articles, query);
  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} top={<Header title="Centro de ayuda" />}>
      <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Search size={20} color={colors.textMuted} />
        <TextInput
          accessibilityLabel="Buscar en el centro de ayuda"
          value={query}
          onChangeText={setQuery}
          placeholder="¿Qué necesitas saber?"
          placeholderTextColor={colors.textMuted}
          autoCorrect={false}
          maxFontSizeMultiplier={2}
          style={[styles.input, { color: colors.text }]}
        />
      </View>
      {shown.map(article => {
        const expanded = open === article.id;
        return (
          <View
            key={article.id}
            style={[styles.article, { backgroundColor: colors.surfaceRaised, borderColor: colors.borderSubtle }]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLabel={article.title}
              onPress={() => setOpen(expanded ? null : article.id)}
              style={styles.head}
            >
              <View style={styles.fill}>
                <Txt variant="caption" weight="semibold" color="textMuted">
                  {article.category.toUpperCase()}
                </Txt>
                <Txt weight="semibold">{article.title}</Txt>
              </View>
              {expanded ? (
                <ChevronUp size={20} color={colors.textMuted} />
              ) : (
                <ChevronDown size={20} color={colors.textMuted} />
              )}
            </Pressable>
            {expanded ? (
              <View style={styles.body}>
                {parseMarkdown(article.body).map((block, index) => (
                  <Txt key={index} selectable weight={block.kind === 'heading' ? 'semibold' : 'regular'}>
                    {block.marker ? `${block.marker} ` : ''}
                    {block.spans.map(span => span.text).join('')}
                  </Txt>
                ))}
              </View>
            ) : null}
          </View>
        );
      })}
      {!shown.length ? (
        <Empty
          icon={<BookOpen size={26} color={colors.brand} />}
          title={query ? 'No encontramos una respuesta' : 'Aún no hay artículos'}
          text={query ? 'Prueba con otras palabras o crea un ticket y te ayudamos.' : undefined}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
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
  article: { borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' },
  head: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[4] },
  body: { gap: space[2], paddingHorizontal: space[4], paddingBottom: space[4] },
});
