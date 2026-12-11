import { satisfactionScoreLabel } from '@shared/satisfaction-model';
import { CheckCircle2, Star } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { satisfactionSchema, useLoad, useOperationId, useWorkspace } from '@/data';
import { radius, space, useTheme } from '@/theme';
import { Button, Card, Field, Notice, Txt } from '@/ui';

/**
 * «¿Cómo te fue?» once a ticket is solved or closed, as in the client portal: one to five stars and a comment.
 * After answering it shows the thanks with what was sent.
 */
export function SatisfactionCard({ ticketId }: { ticketId: number }) {
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const operationId = useOperationId();
  const load = useCallback(
    async () =>
      (await request(`/api/tickets/${ticketId}/satisfaction`, { schema: satisfactionSchema })).data?.satisfaction ??
      null,
    [request, ticketId],
  );
  const survey = useLoad(load);
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = survey.data;
  if (!current) return null;

  if (current.submittedAt && current.score)
    return (
      <Card style={styles.card}>
        <View style={styles.thanks} accessible accessibilityRole="text">
          <CheckCircle2 size={24} color={colors.success} />
          <View style={styles.fill}>
            <Txt weight="semibold">Gracias por tu evaluación</Txt>
            <Txt variant="meta" color="textMuted">
              {current.score}/5 · {satisfactionScoreLabel(current.score)}. Tu opinión nos ayuda a mejorar.
            </Txt>
            {current.comment ? <Txt variant="meta">{current.comment}</Txt> : null}
          </View>
        </View>
      </Card>
    );

  async function send() {
    if (!current || !score) return;
    setBusy(true);
    setError(null);
    const payload = { satisfactionId: current.id, score, comment: comment.trim() };
    try {
      await request(`/api/tickets/${ticketId}/satisfaction`, {
        method: 'POST',
        body: { ...payload, operationId: operationId(JSON.stringify(payload)) },
      });
      await survey.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar tu evaluación.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={styles.card}>
      <Txt weight="semibold" accessibilityRole="header">
        ¿Cómo te fue con este ticket?
      </Txt>
      <View style={styles.stars} accessibilityRole="radiogroup" accessibilityLabel="Calificación de 1 a 5 estrellas">
        {[1, 2, 3, 4, 5].map(value => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ selected: score === value }}
            accessibilityLabel={`${value} de 5: ${satisfactionScoreLabel(value)}`}
            hitSlop={4}
            onPress={() => setScore(value)}
            style={styles.star}
          >
            <Star size={32} color={colors.focus} fill={value <= score ? colors.focus : 'transparent'} />
          </Pressable>
        ))}
      </View>
      <Txt variant="meta" color="textMuted">
        {score ? satisfactionScoreLabel(score) : 'Elige de 1 a 5 estrellas'}
      </Txt>
      {score ? (
        <Field
          label="Comentario (opcional)"
          value={comment}
          onChangeText={setComment}
          multiline
          maxLength={2000}
          placeholder="¿Qué podemos mejorar?"
        />
      ) : null}
      {error ? <Notice text={error} /> : null}
      <Button
        label={busy ? 'Enviando' : 'Enviar evaluación'}
        busy={busy}
        disabled={!score}
        onPress={() => void send()}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { gap: space[3], padding: space[4] },
  thanks: { flexDirection: 'row', gap: space[3], alignItems: 'flex-start' },
  stars: { flexDirection: 'row', gap: space[1] },
  star: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
});
