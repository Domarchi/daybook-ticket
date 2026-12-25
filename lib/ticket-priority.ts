import type { MemberRole, PrioritySource, TicketPriority, UserTier } from './types';

/** The priority a ticket starts with when there is no category to derive from (no requester account). */
export const DEFAULT_TICKET_PRIORITY: TicketPriority = 'normal';
const PRIORITIES: readonly TicketPriority[] = ['low', 'normal', 'high', 'urgent'];
const STAFF: readonly MemberRole[] = ['owner', 'admin', 'agent'];
export const PRIORITY_SOURCES = ['default', 'tier', 'manual'] as const satisfies readonly PrioritySource[];
export type { PrioritySource };

/**
 * F2, decided by the owner: Baja → low, Normal → normal, Alta → high. A category never produces «urgent»: only a person
 * of the team sets it, by hand.
 */
export const TIER_PRIORITY: Readonly<Record<UserTier, Exclude<TicketPriority, 'urgent'>>> = Object.freeze({
  low: 'low',
  normal: 'normal',
  high: 'high',
});

/** The priority a category maps to, or null when the value is not one of the three categories. */
export function tierPriority(tier: unknown): TicketPriority | null {
  return typeof tier === 'string' && Object.hasOwn(TIER_PRIORITY, tier) ? TIER_PRIORITY[tier as UserTier] : null;
}

export type DerivedPriority = { priority: TicketPriority; prioritySource: PrioritySource };

/**
 * The priority a new ticket is saved with, and where it came from. Only at creation, from the requester's category read
 * inside the creating transaction:
 * - a client (portal, inbound mail) never chooses: always the map of their category, whatever the request carries;
 * - a person of the team who leaves it out («Según el solicitante») gets the map too; one who picks it, that value
 *   («manual»);
 * - without a category (no requester account) it is «normal» from the «default» source.
 * The SLA deadline is computed from this value, never from the raw request.
 */
export function creationPriority(
  role: MemberRole,
  requested: TicketPriority | undefined,
  requesterTier: unknown,
): DerivedPriority {
  if (STAFF.includes(role) && requested !== undefined && PRIORITIES.includes(requested))
    return { priority: requested, prioritySource: 'manual' };
  const derived = tierPriority(requesterTier);
  return derived
    ? { priority: derived, prioritySource: 'tier' }
    : { priority: DEFAULT_TICKET_PRIORITY, prioritySource: 'default' };
}

/**
 * A change of requester on an existing ticket: only a priority that came from the category follows the new requester
 * (or falls back to the default without one). A manual or default priority stays; null means «no change».
 */
export function rederivedPriority(current: DerivedPriority, requesterTier: unknown): DerivedPriority | null {
  if (current.prioritySource !== 'tier') return null;
  return creationPriority('client', undefined, requesterTier);
}

/**
 * The priority a ticket was created with, for its frozen SLA outcome: the value before the first recorded `priority`
 * change (ticketEvents), or the current one when it never changed. Every priority change writes that event in the same
 * transaction (lib/ticket-mutations.ts), so no extra column is needed. A corrupt value falls back to the current one.
 */
export function initialPriorityFrom(firstChangeBefore: unknown, current: TicketPriority): TicketPriority {
  return typeof firstChangeBefore === 'string' && PRIORITIES.includes(firstChangeBefore as TicketPriority)
    ? (firstChangeBefore as TicketPriority)
    : current;
}

/** The ticket columns that copy the requester when the ticket is created (migration 0024). */
export type RequesterSnapshot = {
  requesterTier: UserTier | null;
  requesterJobTitle: string | null;
  requesterAreaId: string | null;
  requesterAreaName: string | null;
};
export const NO_REQUESTER_SNAPSHOT: Readonly<RequesterSnapshot> = Object.freeze({
  requesterTier: null,
  requesterJobTitle: null,
  requesterAreaId: null,
  requesterAreaName: null,
});

/** The snapshot of a requester row (members joined with its area). Only client accounts are requesters. */
export function requesterSnapshotOf(
  row:
    | {
        role?: string | null;
        userTier?: string | null;
        jobTitle?: string | null;
        areaId?: string | null;
        areaName?: string | null;
      }
    | null
    | undefined,
): RequesterSnapshot {
  if (!row || row.role !== 'client') return { ...NO_REQUESTER_SNAPSHOT };
  const areaId = row.areaId || null;
  return {
    requesterTier: tierPriority(row.userTier) ? (row.userTier as UserTier) : null,
    requesterJobTitle: row.jobTitle?.trim() || null,
    requesterAreaId: areaId,
    requesterAreaName: areaId ? row.areaName || null : null,
  };
}

const PRIORITY_WORDS: Readonly<Record<TicketPriority, string>> = {
  low: 'Baja',
  normal: 'Normal',
  high: 'Alta',
  urgent: 'Urgente',
};
const TIER_WORDS: Readonly<Record<UserTier, string>> = { low: 'Baja', normal: 'Normal', high: 'Alta' };

/**
 * The hint under «Según el solicitante» in the team's form. Owner and admin (who see categories, F1) read the resulting
 * priority and why; an agent reads only that it follows the requester: the category is never named to them.
 */
export function creationPriorityHint(input: {
  viewerRole: MemberRole;
  /** A Member; owner and admin receive it with "userTier" (StaffMember), an agent without it. */
  requester: object | null;
  /** The option picked in the form: '' (or nothing) is «Según el solicitante». */
  chosen?: string;
}): string {
  if (input.chosen && PRIORITIES.includes(input.chosen as TicketPriority))
    return `Elegida a mano: nacerá con prioridad ${PRIORITY_WORDS[input.chosen as TicketPriority]}, marcada como «Manual».`;
  if (!input.requester) return `Sin cuenta vinculada: nacerá con prioridad ${PRIORITY_WORDS[DEFAULT_TICKET_PRIORITY]}.`;
  const tier = 'userTier' in input.requester ? input.requester.userTier : undefined;
  const derived = tierPriority(tier);
  if ((input.viewerRole === 'owner' || input.viewerRole === 'admin') && derived)
    return `Nacerá con prioridad ${PRIORITY_WORDS[derived]}, por la categoría ${TIER_WORDS[tier as UserTier]} del solicitante.`;
  return 'Se calcula con la categoría del solicitante al crear el ticket.';
}

/** The label of the badge the team sees next to the priority. A default priority has none. */
export const PRIORITY_SOURCE_LABELS: Readonly<Record<PrioritySource, string | null>> = Object.freeze({
  tier: 'Por categoría',
  manual: 'Manual',
  default: null,
});
