import { useLocalSearchParams, useRouter } from 'expo-router';
import { Laptop } from 'lucide-react-native';
import { useCallback, useRef, type ComponentRef } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  STAGE_DESCRIPTIONS,
  STAGE_LABELS,
  TRACK_STAGES,
  clientStatus,
  clientStatusView,
  conversationSchema,
  equipmentListSchema,
  fulfillmentViewSchema,
  ticketNumber,
  useLoad,
  useOperationId,
  useWorkspace,
} from '@/data';
import { useAttachments } from '@/attachments/use-attachments';
import { Composer } from '@/features/composer';
import { Conversation } from '@/features/conversation';
import { SatisfactionCard } from '@/features/satisfaction';
import { longDate } from '@/format/time';
import { space, useTheme } from '@/theme';
import { Badge, Button, Card, Header, Notice, Steps, Txt } from '@/ui';

const SHORT_STAGES = ['Solicitado', 'En gestión', 'Listo', 'Entregado'] as const;

/** Where an ordinary ticket stands for the person who asked, as a short tracking line. */
const TICKET_STEPS = ['Recibido', 'En revisión', 'Solucionado'] as const;
const TICKET_PROGRESS = {
  received: { step: 0, text: 'Lo recibimos. Alguien del equipo lo tomará pronto.' },
  in_review: { step: 1, text: 'Alguien del equipo lo está revisando.' },
  resolved: { step: 2, text: 'Lo dimos por solucionado. Si sigue el problema, responde aquí y se reabre.' },
  closed: { step: 2, text: 'Este ticket está cerrado.' },
} as const;

/** One ticket as the person who asked sees it: where it stands, the conversation and a place to answer. */
export default function ClientTicket() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ticketId = Number(id);
  const router = useRouter();
  const { colors } = useTheme();
  const { data, request, revision, refresh } = useWorkspace();
  const operationId = useOperationId();
  const photos = useAttachments('reply', Number.isFinite(ticketId) ? ticketId : undefined);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  const loadConversation = useCallback(
    async () => (await request(`/api/tickets/${ticketId}/conversation?limit=50`, { schema: conversationSchema })).data,
    [request, ticketId],
  );
  const loadEquipment = useCallback(
    async () =>
      (await request(`/api/tickets/${ticketId}/equipment`, { schema: equipmentListSchema })).data?.equipment ?? [],
    [request, ticketId],
  );
  const loadFulfillment = useCallback(
    async () => (await request(`/api/tickets/${ticketId}/fulfillment`, { schema: fulfillmentViewSchema })).data,
    [request, ticketId],
  );
  const conversation = useLoad(loadConversation, revision);
  const equipment = useLoad(loadEquipment);
  const fulfillment = useLoad(loadFulfillment, revision);

  const ticket = conversation.data?.ticket;
  const viewerId = data?.viewer.id ?? '';

  async function reply(text: string) {
    const attached = photos.payload();
    await request(`/api/tickets/${ticketId}/messages`, {
      method: 'POST',
      body: {
        ...attached,
        operationId: operationId(`${text}:${attached.attachmentIds?.join(',') ?? ''}`),
        kind: 'reply',
        body: text,
      },
    });
    await conversation.reload();
  }

  async function confirmReceipt() {
    await request(`/api/tickets/${ticketId}/fulfillment/receipt`, {
      method: 'POST',
      body: {},
      headers: { 'x-daybook-member-id': viewerId },
    });
    await Promise.all([fulfillment.reload(), refresh()]);
  }

  const status = ticket ? clientStatus(ticket) : null;
  const progress = ticket ? TICKET_PROGRESS[clientStatusView(ticket)] : null;
  const tracked = fulfillment.data?.fulfillment;
  const linked = equipment.data?.[0];

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.fill, { backgroundColor: colors.bg }]}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Header title={Number.isFinite(ticketId) ? ticketNumber(ticketId) : 'Ticket'} mono />
        <ScrollView
          ref={scroll}
          style={styles.fill}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
        >
          {ticket && status ? (
            <>
              <View style={styles.heading}>
                <Txt variant="heading" weight="semibold" accessibilityRole="header">
                  {ticket.subject}
                </Txt>
                <View style={styles.meta}>
                  <Badge label={status.label} tone={status.tone} />
                  {linked ? (
                    <View style={styles.equipment}>
                      <Laptop size={16} color={colors.textMuted} />
                      <Txt variant="meta" color="textMuted">
                        {linked.assetTag ? `${linked.assetTag} · ` : ''}
                        {linked.category}
                      </Txt>
                    </View>
                  ) : null}
                </View>
              </View>
              {tracked ? (
                <Card style={styles.tracking}>
                  <Txt weight="semibold">{STAGE_LABELS[tracked.stage]}</Txt>
                  <Txt variant="meta" color="textMuted">
                    {STAGE_DESCRIPTIONS[tracked.stage]}
                    {tracked.expectedOn ? ` Fecha comprometida: ${longDate(tracked.expectedOn)}.` : ''}
                  </Txt>
                  {tracked.stage === 'cancelled' ? null : (
                    <Steps
                      labels={SHORT_STAGES}
                      current={TRACK_STAGES.indexOf(tracked.stage as (typeof TRACK_STAGES)[number])}
                    />
                  )}
                  {fulfillment.data?.canConfirmReceipt ? (
                    <Button label="Confirmar recepción" variant="secondary" onPress={() => void confirmReceipt()} />
                  ) : null}
                </Card>
              ) : progress ? (
                <Card style={styles.tracking}>
                  <Steps labels={TICKET_STEPS} current={progress.step} />
                  <Txt variant="meta" color="textMuted">
                    {progress.text}
                  </Txt>
                </Card>
              ) : null}
              <Conversation messages={conversation.data?.messages ?? []} viewerId={viewerId} />
              {ticket.status === 'resolved' || ticket.status === 'closed' ? (
                <SatisfactionCard key={`${ticket.id}:${ticket.version}`} ticketId={ticket.id} />
              ) : null}
            </>
          ) : conversation.error ? (
            <>
              <Notice text={conversation.error} />
              <Button label="Reintentar" variant="secondary" onPress={() => void conversation.reload()} />
            </>
          ) : (
            <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel="Cargando el ticket">
              <ActivityIndicator color={colors.text} />
            </View>
          )}
        </ScrollView>
        {ticket?.status === 'closed' ? (
          <View style={[styles.closed, { backgroundColor: colors.surface, borderTopColor: colors.borderSubtle }]}>
            <Txt variant="meta" color="textMuted">
              Este ticket está cerrado. Si necesitas más ayuda, crea uno nuevo.
            </Txt>
            <Button label="Nuevo ticket" variant="secondary" onPress={() => router.replace('/nuevo')} />
          </View>
        ) : ticket ? (
          <Composer placeholder="Escribe una respuesta" photos={{ '': photos }} onSend={reply} />
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { gap: space[4], paddingHorizontal: 20, paddingTop: space[1], paddingBottom: space[5] },
  heading: { gap: 10 },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space[2] },
  equipment: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tracking: { gap: space[2], padding: space[4] },
  loading: { paddingTop: 96, alignItems: 'center' },
  closed: { gap: space[3], padding: space[4], borderTopWidth: 1 },
});
