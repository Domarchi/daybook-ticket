// Una respuesta o nota que se acaba de enviar aparece en la conversación al tiro, antes de que el servidor conteste.
// Mientras espera lleva un id negativo (el servidor nunca los usa), así el chat la reconoce y la dibuja «Enviando…».
// Si el envío falla, sale de la conversación y su texto vuelve al editor (TicketDraftStore.restore).
import type { Member, Message } from './types';
import type { DraftKind } from './ticket-drafts';

export type SentMessage = {
  body: string;
  kind: DraftKind;
  bodyFormat?: 'plain' | 'markdown';
  replyToMessageId?: number | null;
};

/** The pending copy of a message just sent: the author is the person sending it, the time is now. */
export function pendingMessage(
  seq: number,
  author: Pick<Member, 'id' | 'name' | 'role'>,
  ticketId: number,
  sent: SentMessage,
  now: number,
): Message {
  return {
    id: -Math.max(1, Math.trunc(seq)),
    ticketId,
    author: author.name,
    authorMemberId: author.id,
    authorRole: author.role,
    body: sent.body,
    bodyFormat: sent.bodyFormat ?? 'markdown',
    kind: sent.kind,
    createdAt: new Date(now).toISOString(),
    attachments: [],
    replyToMessageId: sent.replyToMessageId ?? null,
  };
}

export function isPendingMessage(message: Pick<Message, 'id'>): boolean {
  return message.id < 0;
}

/** The pending copy leaves, whether the send worked (the real message takes its place) or failed. */
export function dropPending(pending: readonly Message[], id: number): Message[] {
  return pending.filter(message => message.id !== id);
}

/**
 * The real message the server answered with, added to the conversation once. A later refresh brings it again with
 * the same id, so it never shows twice.
 */
export function adoptMessage(messages: readonly Message[], message: Message): Message[] {
  return messages.some(item => item.id === message.id) ? [...messages] : [...messages, message];
}
