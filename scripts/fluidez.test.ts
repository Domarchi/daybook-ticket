// Fluidez del escritorio (diciembre 2026): el chip del plazo, solucionar varios al tiro con vuelta atrás de los que
// fallan, y la respuesta que aparece mientras se envía y vuelve al editor si el envío falla.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { duracionCorta, plazoChip } from '../lib/ticket-plazo';
import {
  applyQueueOverlay,
  beginBulk,
  EMPTY_QUEUE_OVERLAY,
  pruneQueueOverlay,
  rollbackBulk,
  staysInQueue,
} from '../lib/queue-overlay';
import { adoptMessage, dropPending, isPendingMessage, pendingMessage } from '../lib/pending-messages';
import { draftMessage, TicketDraftStore, type DraftScope } from '../lib/ticket-drafts';
import { SlaChip } from '../app/desk-parts/shared';
import type { Message, Ticket } from '../lib/types';

const now = Date.parse('2026-12-09T12:00:00Z');
const minutes = (count: number) => new Date(now + count * 60_000).toISOString();
const ticket = (fields: Partial<Ticket>): Ticket =>
  ({
    id: 8,
    status: 'open',
    createdAt: minutes(-24 * 60),
    dueAt: minutes(24 * 60),
    slaStartedAt: null,
    ...fields,
  }) as Ticket;

test('el plazo se dice corto: minutos, horas, y días con horas', () => {
  assert.equal(duracionCorta(45), '45 min');
  assert.equal(duracionCorta(59.6), '1 h');
  assert.equal(duracionCorta(5 * 60 + 40), '5 h');
  assert.equal(duracionCorta(2 * 1440 + 21 * 60 + 30), '2 d 21 h');
  assert.equal(duracionCorta(3 * 1440), '3 d');
  assert.equal(duracionCorta(-4), '0 min');
});

test('el chip del plazo tiene el tramo de la barra: normal, cerca desde el 75 %, vencido', () => {
  // Creado hace 1 día, vence en 2 d 21 h: menos de la mitad consumida.
  assert.deepEqual(plazoChip(ticket({ dueAt: minutes(2 * 1440 + 21 * 60) }), now), {
    texto: 'Vence en 2 d 21 h',
    tramo: 'normal',
  });
  // Creado hace 4 h, vence en 45 min: más del 75 % consumido.
  assert.deepEqual(plazoChip(ticket({ createdAt: minutes(-240), dueAt: minutes(45) }), now), {
    texto: 'Vence en 45 min',
    tramo: 'cerca',
  });
  assert.deepEqual(plazoChip(ticket({ dueAt: minutes(-180) }), now), { texto: 'Vencido hace 3 h', tramo: 'vencido' });
  assert.equal(plazoChip(ticket({ dueAt: minutes(-2 * 1440 - 60) }), now).texto, 'Vencido hace 2 d 1 h');
  assert.deepEqual(plazoChip(ticket({ dueAt: minutes(0.2) }), now), { texto: 'Vence ahora', tramo: 'cerca' });
  // El plazo corre desde que empezó a contar el acuerdo de servicio, si lo hay.
  assert.equal(
    plazoChip(ticket({ createdAt: minutes(-5000), slaStartedAt: minutes(-60), dueAt: minutes(600) }), now).tramo,
    'normal',
  );
});

test('un ticket terminado dice su estado en vez de «Completado»', () => {
  assert.deepEqual(plazoChip(ticket({ status: 'resolved' }), now), { texto: 'Solucionado', tramo: 'terminado' });
  assert.deepEqual(plazoChip(ticket({ status: 'closed' }), now), { texto: 'Cerrado', tramo: 'terminado' });
});

test('el chip se lee «Plazo: …» y lleva su tramo para el color', () => {
  const html = renderToStaticMarkup(createElement(SlaChip, { ticket: ticket({ dueAt: minutes(-180) }), now }));
  assert.match(
    html,
    /<span class="sla-chip" data-tramo="vencido"><span class="sr-only">Plazo: <\/span>Vencido hace 3 h<\/span>/,
  );
});

test('solucionar varios: cada cola sabe si los tickets terminados se quedan', () => {
  assert.equal(staysInQueue('all', 'resolved'), true);
  assert.equal(staysInQueue('mine', 'closed'), true);
  for (const queue of ['unassigned', 'inprogress', 'overdue', 'open', 'pending']) {
    assert.equal(staysInQueue(queue, 'resolved'), false, queue);
    assert.equal(staysInQueue(queue, 'closed'), false, queue);
  }
  assert.equal(staysInQueue('resolved', 'resolved'), true);
  assert.equal(staysInQueue('resolved', 'closed'), false);
  assert.equal(staysInQueue('closed', 'closed'), true);
});

test('solucionar varios se ve al tiro y los que fallan vuelven como estaban', () => {
  const list = [ticket({ id: 1 }), ticket({ id: 2 }), ticket({ id: 3 })];
  let overlay = beginBulk(EMPTY_QUEUE_OVERLAY, [1, 2], 'resolved', 'unassigned');
  assert.deepEqual(overlay.leaving, [1, 2]);
  assert.deepEqual(
    applyQueueOverlay(list, overlay).map(item => item.status),
    ['resolved', 'resolved', 'open'],
    'the list shows the new state before the server answers',
  );
  // The server refused #2: it comes back to the list, open, and stops leaving; #1 keeps going.
  overlay = rollbackBulk(overlay, [2]);
  assert.deepEqual(overlay.leaving, [1]);
  assert.deepEqual(
    applyQueueOverlay(list, overlay).map(item => item.status),
    ['resolved', 'open', 'open'],
  );
  // Nothing to roll back: the same overlay, so nothing re-renders.
  assert.equal(rollbackBulk(overlay, []), overlay);
  // While the server's list still brings #1 open, the overlay holds; once #1 is gone, it lets go.
  assert.equal(pruneQueueOverlay(overlay, list), overlay);
  assert.deepEqual(pruneQueueOverlay(overlay, [list[1], list[2]]), EMPTY_QUEUE_OVERLAY);
});

test('en una cola que guarda los terminados, el estado cambia y nadie sale', () => {
  const list = [ticket({ id: 4 }), ticket({ id: 5, status: 'resolved' })];
  const overlay = beginBulk(EMPTY_QUEUE_OVERLAY, [4], 'resolved', 'all');
  assert.deepEqual(overlay.leaving, []);
  assert.equal(applyQueueOverlay(list, overlay)[0].status, 'resolved');
  // The server confirms: the override is no longer needed.
  assert.deepEqual(pruneQueueOverlay(overlay, [{ id: 4, status: 'resolved' }]).status, {});
  // A failure leaves it open again.
  assert.equal(applyQueueOverlay(list, rollbackBulk(overlay, [4]))[0].status, 'open');
});

const owner: DraftScope = { memberId: 'member-owner', role: 'owner', ticketId: 8 };
function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}
const author = { id: 'member-owner', name: 'Propietaria de Prueba', role: 'owner' as const };

test('la respuesta aparece al tiro como pendiente y el servidor la reemplaza por la real', () => {
  const pending = pendingMessage(1, author, 8, { body: 'Ya revisamos el equipo.', kind: 'reply' }, now);
  assert.ok(isPendingMessage(pending));
  assert.equal(pending.authorMemberId, 'member-owner');
  assert.equal(pending.createdAt, new Date(now).toISOString());
  const conversation: Message[] = [{ ...pending, id: 40, body: 'Hola', authorMemberId: 'client' }];
  const saved: Message = { ...pending, id: 41 };
  const shown = adoptMessage(conversation, saved);
  assert.deepEqual(
    shown.map(message => message.id),
    [40, 41],
  );
  assert.deepEqual(dropPending([pending], pending.id), []);
  // A refresh that brings the same message again does not show it twice.
  assert.equal(adoptMessage(shown, saved).length, 2);
});

test('si el envío falla, el texto vuelve al editor y la conversación queda como estaba', () => {
  const store = new TicketDraftStore(storage());
  store.edit(owner, 'Ya revisamos el equipo.');
  store.setReferences(owner, 'reply', { replyToMessageId: 12 });
  const sent = draftMessage(store.read(owner));
  const pending = pendingMessage(2, author, 8, sent, now);
  // Sending: the field empties at once and the pending copy is in the conversation.
  store.complete(owner, sent);
  assert.equal(store.read(owner).reply, '');
  let list = [pending];
  // The server fails: the copy leaves, the text and its quote come back.
  list = dropPending(list, pending.id);
  assert.deepEqual(list, []);
  assert.deepEqual(draftMessage(store.restore(owner, sent)), {
    kind: 'reply',
    body: 'Ya revisamos el equipo.',
    replyToMessageId: 12,
  });
});

test('si mientras tanto se escribió otra cosa, el texto que falló va primero y no se pierde nada', () => {
  const store = new TicketDraftStore(storage());
  const sent = { kind: 'reply' as const, body: 'Primera respuesta' };
  store.edit(owner, 'Primera respuesta');
  store.complete(owner, sent);
  store.edit(owner, 'Algo más');
  assert.equal(store.restore(owner, sent).reply, 'Primera respuesta\n\nAlgo más');
  // A note that failed comes back as a note, even if the person switched to the public reply.
  store.selectKind(owner, 'reply');
  const note = { kind: 'note' as const, body: 'Diagnóstico interno' };
  const restored = store.restore(owner, note);
  assert.equal(restored.kind, 'note');
  assert.equal(restored.note, 'Diagnóstico interno');
  // A client never gets an internal note written into their draft.
  const client: DraftScope = { memberId: 'member-client', role: 'client', ticketId: 8 };
  assert.equal(store.restore(client, note).note, '');
});

test('una recarga a mitad del envío no pierde el texto: vuelve al editor con la misma operación', async () => {
  const { DraftOperations } = await import('../lib/draft-operations');
  const { ticketDraftKey } = await import('../lib/ticket-drafts');
  const browser = storage();
  let number = 0;
  const operations = new DraftOperations(browser, () => `operation-${++number}`);
  const store = new TicketDraftStore(browser, operations);
  store.edit(owner, 'Respuesta en camino');
  const sent = draftMessage(store.read(owner));
  const payload = { ...sent, draftId: 'draft-1', attachmentIds: [], bodyFormat: 'markdown' as const };
  const scope = `${ticketDraftKey(owner)}.reply`;
  const id = operations.forPayload(scope, payload);
  store.complete(owner, sent);
  // The page reloads before the server answers.
  const reloadOperations = new DraftOperations(browser, () => `operation-${++number}`);
  const recovered = draftMessage(new TicketDraftStore(browser, reloadOperations).read(owner));
  assert.deepEqual(recovered, { kind: 'reply', body: 'Respuesta en camino' });
  assert.equal(
    reloadOperations.forPayload(scope, { ...recovered, draftId: 'draft-1', attachmentIds: [], bodyFormat: 'markdown' }),
    id,
  );
  // Once the server stored it, the attempt is cleared and a reload finds the field empty.
  reloadOperations.clear(scope);
  assert.equal(new TicketDraftStore(browser, new DraftOperations(browser)).read(owner).reply, '');
});
