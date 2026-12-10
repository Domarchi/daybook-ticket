import { contactPhoneHref } from '@shared/contact-phone';
import { useLocalSearchParams } from 'expo-router';
import { Ellipsis, History, Laptop, Phone, User } from 'lucide-react-native';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { z } from 'zod';

import {
  PRIORITY_LABELS,
  PRIORITY_TONES,
  conversationSchema,
  equipmentListSchema,
  fulfillmentViewSchema,
  savedRepliesSchema,
  isOpen,
  staffStatus,
  ticketNumber,
  ticketSchema,
  useLoad,
  useOperationId,
  useWorkspace,
} from '@/data';
import { useAttachments } from '@/attachments/use-attachments';
import { Composer, type ComposerMode } from '@/features/composer';
import { Conversation } from '@/features/conversation';
import { StaffRequirement, type FulfillmentChange } from '@/features/fulfillment-staff';
import { TicketActions, type TicketChange } from '@/features/ticket-actions';
import { TicketActivity } from '@/features/ticket-activity';
import { due } from '@/format/time';
import { space, useTheme } from '@/theme';
import { Badge, Button, Card, Header, IconButton, Notice, Txt } from '@/ui';

const MODES: readonly ComposerMode[] = [
  { id: 'reply', label: 'Respuesta al cliente', placeholder: 'Escribe al cliente' },
  { id: 'note', label: 'Nota interna', placeholder: 'Nota para el equipo (el cliente no la ve)' },
];
const changedSchema = z.object({ ticket: ticketSchema });

/** One ticket as the support team works it: who asks, how to reach them, the whole conversation and the actions. */
export default function StaffTicket() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ticketId = Number(id);
  const { colors } = useTheme();
  const { data, request, revision, refresh } = useWorkspace();
  const operationId = useOperationId();
  const replyPhotos = useAttachments('reply', Number.isFinite(ticketId) ? ticketId : undefined);
  const notePhotos = useAttachments('note', Number.isFinite(ticketId) ? ticketId : undefined);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [actions, setActions] = useState(false);
  const [activity, setActivity] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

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
  const loadReplies = useCallback(
    async () => (await request('/api/saved-replies', { schema: savedRepliesSchema })).data?.savedReplies ?? [],
    [request],
  );
  const conversation = useLoad(loadConversation, revision);
  const equipment = useLoad(loadEquipment);
  const fulfillment = useLoad(loadFulfillment, revision);
  const replies = useLoad(loadReplies);

  const ticket = conversation.data?.ticket;
  const viewer = data?.viewer;
  const requester = data?.members.find(member => member.id === ticket?.requesterMemberId);
  const company = data?.companies.find(item => item.id === ticket?.customerCompanyId)?.name;
  const staff = (data?.members ?? []).filter(member => member.role !== 'client' && member.status === 'active');
  const linked = equipment.data?.[0];

  async function send(text: string, mode: string) {
    const attached = (mode === 'note' ? notePhotos : replyPhotos).payload();
    await request(`/api/tickets/${ticketId}/messages`, {
      method: 'POST',
      body: {
        ...attached,
        operationId: operationId(`${mode}:${text}:${attached.attachmentIds?.join(',') ?? ''}`),
        kind: mode === 'note' ? 'note' : 'reply',
        body: text,
      },
    });
    await conversation.reload();
  }

  /**
   * Every change carries the version the person is looking at: the server refuses a stale one where it matters
   * (who is responsible, the classification, the company), as on the web.
   */
  async function change(update: TicketChange) {
    if (!ticket) return;
    try {
      await request(`/api/tickets/${ticketId}`, {
        method: 'PATCH',
        body: { ...update, expectedVersion: ticket.version },
        schema: changedSchema,
      });
    } finally {
      await Promise.all([conversation.reload(), fulfillment.reload(), refresh()]);
    }
  }

  /** A requirement's stage, delay, date or delivery, with the version of its follow-up. */
  async function changeFulfillment(update: FulfillmentChange) {
    const version = fulfillment.data?.fulfillment?.version ?? 0;
    try {
      await request(`/api/tickets/${ticketId}/fulfillment`, {
        method: 'PATCH',
        body: { ...update, expectedVersion: version },
      });
    } finally {
      await Promise.all([fulfillment.reload(), conversation.reload(), refresh()]);
    }
  }

  async function startFulfillment() {
    try {
      await request(`/api/tickets/${ticketId}/fulfillment`, { method: 'POST', body: {} });
    } finally {
      await Promise.all([fulfillment.reload(), refresh()]);
    }
  }

  async function claim() {
    if (!ticket) return;
    setClaiming(true);
    setClaimError(null);
    try {
      await request(`/api/tickets/${ticketId}/claim`, {
        method: 'POST',
        body: { expectedVersion: ticket.version },
        schema: changedSchema,
      });
    } catch (cause) {
      setClaimError(cause instanceof Error ? cause.message : 'No pudimos asignarte el ticket.');
    } finally {
      await Promise.all([conversation.reload(), refresh()]);
      setClaiming(false);
    }
  }

  const status = ticket ? staffStatus(ticket) : null;
  const deadline = ticket && isOpen(ticket) && ticket.dueAt ? due(ticket.dueAt) : null;

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.fill, { backgroundColor: colors.bg }]}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Header
          title={Number.isFinite(ticketId) ? ticketNumber(ticketId) : 'Ticket'}
          mono
          action={
            ticket ? (
              <View style={styles.headerActions}>
                <IconButton label="Actividad del ticket" onPress={() => setActivity(true)}>
                  <History size={22} color={colors.text} />
                </IconButton>
                <IconButton label="Acciones del ticket" onPress={() => setActions(true)}>
                  <Ellipsis size={24} color={colors.text} />
                </IconButton>
              </View>
            ) : undefined
          }
        />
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
                  <Badge label={PRIORITY_LABELS[ticket.priority]} tone={PRIORITY_TONES[ticket.priority]} />
                  {deadline ? (
                    <Txt
                      variant="meta"
                      weight={deadline.urgent ? 'semibold' : 'regular'}
                      color={deadline.urgent ? 'danger' : 'textMuted'}
                    >
                      {deadline.text}
                    </Txt>
                  ) : null}
                </View>
              </View>
              <Card style={styles.people}>
                <View style={styles.row}>
                  <User size={20} color={colors.textMuted} />
                  <Txt style={styles.fill}>
                    <Txt weight="semibold">{ticket.requesterName}</Txt>
                    {company ? <Txt color="textMuted"> · {company}</Txt> : null}
                  </Txt>
                </View>
                {requester?.phone ? (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`Llamar a ${ticket.requesterName}, ${requester.phone}`}
                    onPress={() => void Linking.openURL(contactPhoneHref(requester.phone ?? ''))}
                    style={[styles.row, styles.divided, { borderTopColor: colors.borderSubtle }]}
                  >
                    <Phone size={20} color={colors.textMuted} />
                    <Txt style={[styles.fill, styles.link]}>{requester.phone}</Txt>
                    <Txt variant="meta" color="textMuted">
                      Llamar
                    </Txt>
                  </Pressable>
                ) : null}
                {linked ? (
                  <View style={[styles.row, styles.divided, { borderTopColor: colors.borderSubtle }]}>
                    <Laptop size={20} color={colors.textMuted} />
                    <Txt style={styles.fill}>
                      <Txt weight="semibold">{linked.assetTag ?? linked.name}</Txt>
                      <Txt color="textMuted"> · {linked.model || linked.category}</Txt>
                    </Txt>
                  </View>
                ) : null}
                <View style={[styles.row, styles.divided, { borderTopColor: colors.borderSubtle }]}>
                  <Txt variant="meta" color="textMuted" style={styles.fill}>
                    Responsable: {ticket.assignee || 'sin asignar'}
                  </Txt>
                </View>
              </Card>
              {fulfillment.data ? (
                <StaffRequirement view={fulfillment.data} onStart={startFulfillment} onChange={changeFulfillment} />
              ) : null}
              {isOpen(ticket) && !ticket.assigneeMemberId ? (
                <>
                  {claimError ? <Notice text={claimError} /> : null}
                  <Button
                    label={claiming ? 'Tomando' : 'Tomar este ticket'}
                    variant="secondary"
                    busy={claiming}
                    onPress={() => void claim()}
                  />
                </>
              ) : null}
              <Conversation messages={conversation.data?.messages ?? []} viewerId={viewer?.id ?? ''} />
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
        {ticket ? (
          <Composer
            placeholder="Escribe al cliente"
            modes={MODES}
            photos={{ reply: replyPhotos, note: notePhotos }}
            savedReplies={replies.data ?? undefined}
            onSend={send}
          />
        ) : null}
      </KeyboardAvoidingView>
      {ticket ? (
        <TicketActions
          visible={actions}
          ticket={ticket}
          staff={staff}
          companies={data?.companies ?? []}
          viewerId={viewer?.id ?? ''}
          onChange={change}
          onClose={() => setActions(false)}
        />
      ) : null}
      {ticket && data && activity ? (
        <TicketActivity ticketId={ticketId} data={data} visible onClose={() => setActivity(false)} />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  content: { gap: space[4], paddingHorizontal: 20, paddingTop: space[1], paddingBottom: space[5] },
  heading: { gap: 10 },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space[2] },
  people: { paddingHorizontal: 14 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: space[2] },
  divided: { borderTopWidth: 1 },
  link: { textDecorationLine: 'underline' },
  loading: { paddingTop: 96, alignItems: 'center' },
});
