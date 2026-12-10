// Solucionar o cerrar varios tickets desde la bandeja se ve al tiro: la lista muestra el estado nuevo antes de que el
// servidor conteste, y los tickets que ya no caben en la cola salen con su animación. Si alguno falla, vuelve a la
// lista como estaba. Cuentas puras: el escritorio guarda el estado y llama a estas funciones.
import type { Ticket } from './types';

export type BulkStatus = 'resolved' | 'closed';

export type QueueOverlay = {
  /** El estado que la lista muestra mientras el servidor confirma, por ticket. */
  status: Readonly<Record<number, BulkStatus>>;
  /** Los tickets que salen de la cola: se animan y quedan ocultos hasta que la lista del servidor ya no los trae. */
  leaving: readonly number[];
};

export const EMPTY_QUEUE_OVERLAY: QueueOverlay = { status: {}, leaving: [] };

/**
 * Si un ticket con este estado nuevo sigue en la cola que se está mirando (las mismas reglas que getTicketPage en
 * lib/ticket-search.ts). «Todos» y «Mis tickets» no filtran por estado; las colas de trabajo abierto no guardan los
 * terminados; «Solucionados» y «Cerrados» guardan solo el suyo.
 */
export function staysInQueue(queue: string, status: BulkStatus): boolean {
  if (queue === 'all' || queue === 'mine') return true;
  if (queue === 'resolved' || queue === 'closed') return queue === status;
  return false;
}

/** The change starts: every ticket shows its new state, and the ones that no longer fit the queue start leaving. */
export function beginBulk(
  overlay: QueueOverlay,
  ids: readonly number[],
  status: BulkStatus,
  queue: string,
): QueueOverlay {
  const next = { ...overlay.status };
  for (const id of ids) next[id] = status;
  const leaving = staysInQueue(queue, status) ? overlay.leaving : [...new Set([...overlay.leaving, ...ids])];
  return { status: next, leaving };
}

/** The tickets the server did not change go back exactly as they were: their old state, and back in the list. */
export function rollbackBulk(overlay: QueueOverlay, failed: readonly number[]): QueueOverlay {
  if (!failed.length) return overlay;
  const lost = new Set(failed);
  const status = Object.fromEntries(Object.entries(overlay.status).filter(([id]) => !lost.has(Number(id)))) as Record<
    number,
    BulkStatus
  >;
  return { status, leaving: overlay.leaving.filter(id => !lost.has(id)) };
}

/**
 * Once the server's list catches up, the overlay has nothing left to say: a ticket that is gone from the list stops
 * leaving, and a state the server already shows stops being overridden.
 */
export function pruneQueueOverlay(
  overlay: QueueOverlay,
  tickets: readonly Pick<Ticket, 'id' | 'status'>[],
): QueueOverlay {
  const listed = new Map(tickets.map(ticket => [ticket.id, ticket.status]));
  const statusEntries = Object.entries(overlay.status).filter(([id, status]) => {
    const server = listed.get(Number(id));
    return server !== undefined && server !== status;
  });
  const leaving = overlay.leaving.filter(id => listed.has(id));
  if (statusEntries.length === Object.keys(overlay.status).length && leaving.length === overlay.leaving.length)
    return overlay;
  return { status: Object.fromEntries(statusEntries) as Record<number, BulkStatus>, leaving };
}

/** The list as the person should see it now: the server's tickets with the states still being saved. */
export function applyQueueOverlay<T extends Pick<Ticket, 'id' | 'status'>>(
  tickets: readonly T[],
  overlay: QueueOverlay,
): T[] {
  if (!Object.keys(overlay.status).length) return [...tickets];
  return tickets.map(ticket => {
    const status = overlay.status[ticket.id];
    return status && ticket.status !== status ? { ...ticket, status } : ticket;
  });
}
