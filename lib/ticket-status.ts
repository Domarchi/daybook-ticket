/**
 * Ticket states. Four are shown to people, but only three are stored:
 *
 *   Sin asignar  = open, nobody responsible          (derived)
 *   En proceso   = open, someone responsible         (derived)
 *   Solucionado  = resolved                          (stored)
 *   Cerrado      = closed, set by a person           (stored, final until someone reopens it)
 *
 * "pending" ("En espera") is retired. It is never written any more, but old rows, backups and exports can still
 * carry it, so it is accepted when reading and treated as open work.
 */
export type TicketStatus = 'open' | 'pending' | 'resolved' | 'closed';
export type WritableTicketStatus = Exclude<TicketStatus, 'pending'>;
export const WRITABLE_TICKET_STATUSES = ['open', 'resolved', 'closed'] as const;

export type StatusView = 'unassigned' | 'in_progress' | 'resolved' | 'closed';
export const STATUS_VIEW_LABELS: Record<StatusView, string> = {
  unassigned: 'Sin asignar',
  in_progress: 'En proceso',
  resolved: 'Solucionado',
  closed: 'Cerrado',
};
/** The visible state of a ticket, from the two facts that decide it. */
export function statusView(ticket: { status: string; assigneeMemberId?: string | null }): StatusView {
  if (ticket.status === 'closed') return 'closed';
  if (ticket.status === 'resolved') return 'resolved';
  return ticket.assigneeMemberId ? 'in_progress' : 'unassigned';
}
export function statusLabel(ticket: { status: string; assigneeMemberId?: string | null }): string {
  return STATUS_VIEW_LABELS[statusView(ticket)];
}
/**
 * What a client sees. Who on the team holds the ticket is internal, so the client never reads «Sin asignar»: their
 * request was «Recibido», then it is «En revisión» once someone works on it. Solved and closed read the same as on the
 * desk.
 */
export type ClientStatusView = 'received' | 'in_review' | 'resolved' | 'closed';
export const CLIENT_STATUS_LABELS: Record<ClientStatusView, string> = {
  received: 'Recibido',
  in_review: 'En revisión',
  resolved: STATUS_VIEW_LABELS.resolved,
  closed: STATUS_VIEW_LABELS.closed,
};
const CLIENT_VIEW: Record<StatusView, ClientStatusView> = {
  unassigned: 'received',
  in_progress: 'in_review',
  resolved: 'resolved',
  closed: 'closed',
};
export function clientStatusView(ticket: { status: string; assigneeMemberId?: string | null }): ClientStatusView {
  return CLIENT_VIEW[statusView(ticket)];
}
export function clientStatusLabel(ticket: { status: string; assigneeMemberId?: string | null }): string {
  return CLIENT_STATUS_LABELS[clientStatusView(ticket)];
}
/** The portal's filter: each client label, and the inbox queue that holds it. */
export const CLIENT_STATUS_FILTERS: { queue: 'unassigned' | 'inprogress' | 'resolved' | 'closed'; label: string }[] = [
  { queue: 'unassigned', label: CLIENT_STATUS_LABELS.received },
  { queue: 'inprogress', label: CLIENT_STATUS_LABELS.in_review },
  { queue: 'resolved', label: CLIENT_STATUS_LABELS.resolved },
  { queue: 'closed', label: CLIENT_STATUS_LABELS.closed },
];

/**
 * A stored status in the ticket's history, named as the desk names it today. "open" depends on who was responsible
 * at that moment, so it reads «Sin asignar» or «En proceso», never a raw «Abierto».
 */
export function historyStatusLabel(value: string, assigneeMemberId: string | null): string {
  if (value === 'pending') return 'En espera (retirado)';
  return statusLabel({ status: value, assigneeMemberId });
}
/**
 * Who was responsible right after each event of a ticket's history (oldest first), walking back from today's
 * responsible through the recorded assignment changes.
 */
export function assigneesAlongHistory(
  events: { action: string; beforeValue: string | null }[],
  currentAssigneeId: string | null,
): (string | null)[] {
  const result: (string | null)[] = new Array(events.length);
  let assignee = currentAssigneeId;
  for (let index = events.length - 1; index >= 0; index--) {
    result[index] = assignee;
    if (events[index].action === 'assigneeMemberId') assignee = events[index].beforeValue;
    else if (events[index].action === 'automatic_assignment') assignee = null;
  }
  return result;
}

/** For lists that know the status but not who is responsible: open work is just "Abierto". */
export function statusLabelCoarse(status: string): string {
  return status === 'closed'
    ? STATUS_VIEW_LABELS.closed
    : status === 'resolved'
      ? STATUS_VIEW_LABELS.resolved
      : 'Abierto';
}
/** Existing colours are reused: amber for waiting for someone, blue for work under way, green, and a new neutral grey. */
export const STATUS_VIEW_CLASS: Record<StatusView, string> = {
  unassigned: 'pending',
  in_progress: 'open',
  resolved: 'resolved',
  closed: 'closed',
};

/** Work is finished (the SLA clock stops, no reminders, not in the active queues). */
export function isFinished(status: string): boolean {
  return status === 'resolved' || status === 'closed';
}
export function isActive(status: string): boolean {
  return !isFinished(status);
}
/** Solved tickets: the ones marked solved plus the closed ones (closing is only allowed after solving). */
export function solvedCount(counts: { resolved?: number; closed?: number }): number {
  return (counts.resolved ?? 0) + (counts.closed ?? 0);
}
/** SQL fragments. `${alias}.status` must be a column of tickets. */
export const FINISHED_SQL = `('resolved','closed')`;
export function activeSql(column = 'status'): string {
  return `${column} NOT IN ${FINISHED_SQL}`;
}

/**
 * What a status change may do. Closing is a deliberate step after solving; a closed ticket only goes back to open.
 * Returns the message to show when the change is not allowed.
 */
export function statusChangeProblem(from: string, to: string): string | null {
  if (from === to) return null;
  if (to === 'closed' && from !== 'resolved') return 'Marca primero el ticket como solucionado para poder cerrarlo.';
  if (from === 'closed' && to !== 'open') return 'Un ticket cerrado solo puede reabrirse.';
  return null;
}

/** The options of a status control: the first one keeps the stored value "open" but is named from the responsible. */
export function statusOptions(ticket: {
  status: string;
  assigneeMemberId?: string | null;
}): { value: WritableTicketStatus; label: string }[] {
  const open = ticket.assigneeMemberId ? STATUS_VIEW_LABELS.in_progress : STATUS_VIEW_LABELS.unassigned;
  const all: { value: WritableTicketStatus; label: string }[] = [
    { value: 'open', label: open },
    { value: 'resolved', label: STATUS_VIEW_LABELS.resolved },
    { value: 'closed', label: STATUS_VIEW_LABELS.closed },
  ];
  return all.filter(option => !statusChangeProblem(ticket.status, option.value) || option.value === 'open');
}

/** Queues of the inbox. The old "open" and "pending" are still understood (saved filters) and mean active work. */
export const TICKET_QUEUES = [
  'all',
  'open',
  'pending',
  'unassigned',
  'inprogress',
  'resolved',
  'closed',
  'mine',
  'overdue',
] as const;
export type TicketQueue = (typeof TICKET_QUEUES)[number];
export function isTicketQueue(value: unknown): value is TicketQueue {
  return typeof value === 'string' && (TICKET_QUEUES as readonly string[]).includes(value);
}
