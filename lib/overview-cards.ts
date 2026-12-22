/**
 * The Resumen's cards (Dashboard, parte 1). Each card opens an existing queue of the inbox (ticket-search) and shows
 * the same number that list will total: both come from the same scopeFor (lib/ticket-search.ts), and the click
 * leaves only the card's filters, so a priority, company or search saved in the inbox cannot change the total.
 *
 * Scope «Mis tickets» is agent=<me> (`mine` of getTicketCounts); «Todo el espacio» is the whole workspace the person
 * can see. «Mi equipo» arrives with F4. Client-safe: no server imports.
 */
import type { TicketPriorityFilter } from './ticket-search-query';
import type { TicketQueue } from './ticket-status';

export type OverviewScope = 'all' | 'mine';
export const OVERVIEW_SCOPES: readonly { value: OverviewScope; label: string }[] = [
  { value: 'mine', label: 'Mis tickets' },
  { value: 'all', label: 'Todo el espacio' },
];
export function isOverviewScope(value: unknown): value is OverviewScope {
  return value === 'all' || value === 'mine';
}

type CountField =
  | 'unassigned'
  | 'inProgress'
  | 'resolved'
  | 'overdue'
  | 'elevated'
  | 'mineInProgress'
  | 'mineResolved'
  | 'mineOverdue'
  | 'mineElevated';
export interface OverviewTarget {
  queue: TicketQueue;
  priority: TicketPriorityFilter;
  /** The counter with the whole workspace, and with agent=<me> (null: the card is not shown in «Mis tickets»). */
  all: CountField;
  mine: CountField | null;
}
export interface OverviewCard extends OverviewTarget {
  label: string;
}

export const OVERVIEW_CARDS: readonly OverviewCard[] = [
  { label: 'Sin asignar', queue: 'unassigned', priority: 'all', all: 'unassigned', mine: null },
  { label: 'En proceso', queue: 'inprogress', priority: 'all', all: 'inProgress', mine: 'mineInProgress' },
  { label: 'Solucionados', queue: 'resolved', priority: 'all', all: 'resolved', mine: 'mineResolved' },
  { label: 'SLA vencido', queue: 'overdue', priority: 'all', all: 'overdue', mine: 'mineOverdue' },
];
/**
 * The cards of a scope. «Mis tickets» leaves out «Sin asignar»: a ticket of mine always has a responsible, so the
 * card would only ever read 0. «Todo el espacio» shows all four.
 */
export function overviewCards(scope: OverviewScope): readonly OverviewCard[] {
  return scope === 'mine' ? OVERVIEW_CARDS.filter(card => card.mine) : OVERVIEW_CARDS;
}
/** «Prioridad alta»: still open (queue «open» = not finished) and high or urgent now. */
export const ELEVATED_CARD: OverviewTarget = {
  queue: 'open',
  priority: 'elevated',
  all: 'elevated',
  mine: 'mineElevated',
};

export function overviewCount(
  counts: Partial<Record<string, number>>,
  target: Pick<OverviewTarget, 'all' | 'mine'>,
  scope: OverviewScope,
): number {
  const field = scope === 'mine' ? target.mine : target.all;
  return field ? (counts[field] ?? 0) : 0;
}

/** The inbox filters a card opens: its queue (and priority), the scope's agent, nothing else. */
export function overviewFilters(
  target: Pick<OverviewTarget, 'queue' | 'priority'>,
  scope: OverviewScope,
  memberId: string,
) {
  return {
    queue: target.queue,
    priority: target.priority,
    department: 'all',
    category: 'all',
    company: 'all',
    agent: scope === 'mine' ? memberId : 'all',
  };
}
