import { MessageSquareQuote, Plus } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { WorkspaceGate, savedRepliesSchema, useLoad, useWorkspace, type SavedReply, type WorkspaceData } from '@/data';
import { canManage } from '@/features/people/model';
import { filterReplies } from '@/features/saved-replies';
import { radius, space, useTheme } from '@/theme';
import { Button, Empty, Field, Header, Notice, Screen, Sheet, Txt } from '@/ui';

type Draft = { id: string | null; title: string; category: string; body: string };

export default function SavedRepliesScreen() {
  return <WorkspaceGate>{data => <Replies data={data} />}</WorkspaceGate>;
}

/** «Respuestas guardadas del equipo»: the team reads them; administrators create, edit and delete them. */
function Replies({ data }: { data: WorkspaceData }) {
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const admin = canManage(data.viewer.role);
  const load = useCallback(
    async () => (await request('/api/saved-replies', { schema: savedRepliesSchema })).data?.savedReplies ?? [],
    [request],
  );
  const replies = useLoad(load);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = filterReplies(replies.data ?? [], query);

  async function save() {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const body = { title: editing.title.trim(), category: editing.category.trim(), body: editing.body.trim() };
      await request(editing.id ? `/api/saved-replies/${editing.id}` : '/api/saved-replies', {
        method: editing.id ? 'PATCH' : 'POST',
        body,
      });
      await replies.reload();
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar la respuesta.');
    } finally {
      setBusy(false);
    }
  }

  function remove(reply: SavedReply) {
    Alert.alert('Eliminar respuesta', `«${reply.title}» dejará de estar disponible para el equipo.`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar',
        style: 'destructive',
        onPress: () =>
          void request(`/api/saved-replies/${reply.id}`, { method: 'DELETE' })
            .then(() => replies.reload())
            .then(() => setEditing(null))
            .catch(cause => setError(cause instanceof Error ? cause.message : 'No pudimos eliminarla.')),
      },
    ]);
  }

  const ready = editing && editing.title.trim() && editing.category.trim() && editing.body.trim();
  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title="Respuestas guardadas" />}
      onRefresh={replies.reload}
    >
      {admin ? (
        <Button
          label="Nueva respuesta"
          icon={<Plus size={20} color={colors.actionText} />}
          onPress={() => setEditing({ id: null, title: '', category: '', body: '' })}
        />
      ) : null}
      <Field label="Buscar" value={query} onChangeText={setQuery} placeholder="Título, categoría o texto" />
      {error && !editing ? <Notice text={error} /> : null}
      {shown.map(reply => (
        <Pressable
          key={reply.id}
          accessibilityRole={admin ? 'button' : 'text'}
          accessibilityLabel={`${reply.title}. ${reply.category ?? ''}.${admin ? ' Toca para editar.' : ''}`}
          disabled={!admin}
          onPress={() =>
            setEditing({ id: reply.id, title: reply.title, category: reply.category ?? '', body: reply.body })
          }
          style={({ pressed }) => [
            styles.reply,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
          ]}
        >
          <View style={styles.head}>
            <Txt weight="semibold" style={styles.fill}>
              {reply.title}
            </Txt>
            <Txt variant="caption" color="textMuted">
              {reply.category}
            </Txt>
          </View>
          <Txt variant="meta" color="textMuted" numberOfLines={3}>
            {reply.body}
          </Txt>
        </Pressable>
      ))}
      {replies.data && !shown.length ? (
        <Empty
          icon={<MessageSquareQuote size={26} color={colors.brand} />}
          title={query ? 'Ninguna respuesta coincide' : 'Aún no hay respuestas guardadas'}
          text={!query && admin ? 'Crea las que el equipo escribe una y otra vez.' : undefined}
        />
      ) : null}
      {editing ? (
        <Sheet
          visible
          title={editing.id ? 'Editar respuesta' : 'Nueva respuesta'}
          onClose={() => setEditing(null)}
          footer={
            <View style={styles.footer}>
              {editing.id ? (
                <View style={styles.fill}>
                  <Button
                    label="Eliminar"
                    variant="secondary"
                    disabled={busy}
                    onPress={() => {
                      const reply = replies.data?.find(item => item.id === editing.id);
                      if (reply) remove(reply);
                    }}
                  />
                </View>
              ) : null}
              <View style={styles.fill}>
                <Button
                  label={busy ? 'Guardando' : 'Guardar'}
                  busy={busy}
                  disabled={!ready}
                  onPress={() => void save()}
                />
              </View>
            </View>
          }
        >
          <Field
            label="Título"
            value={editing.title}
            onChangeText={title => setEditing({ ...editing, title })}
            maxLength={160}
          />
          <Field
            label="Categoría"
            value={editing.category}
            onChangeText={category => setEditing({ ...editing, category })}
            maxLength={160}
            placeholder="Ej.: Acceso, Equipos"
          />
          <Field
            label="Texto"
            value={editing.body}
            onChangeText={body => setEditing({ ...editing, body })}
            multiline
            maxLength={20000}
          />
          {error ? <Notice text={error} /> : null}
        </Sheet>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  reply: { gap: 4, padding: space[3], borderWidth: 1, borderRadius: radius.card },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: space[2] },
  footer: { flexDirection: 'row', gap: space[3] },
});
