import { clientStatusLabel, clientStatusView, statusLabel, statusView } from '@shared/ticket-status';
import { ticketNumber } from '@shared/ticket-number';

import { ago } from '@/format/time';
import type { BadgeTone } from '@/ui';

import type { Ticket } from './schemas';

const CLIENT_TONES = { received: 'warning', in_review: 'info', resolved: 'success', closed: 'neutral' } as const;
const STAFF_TONES = { unassigned: 'warning', in_progress: 'info', resolved: 'success', closed: 'neutral' } as const;

export const PRIORITY_LABELS = { low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente' } as const;
export const PRIORITY_TONES: Record<Ticket['priority'], BadgeTone> = {
  low: 'neutral',
  normal: 'neutral',
  high: 'warning',
  urgent: 'danger',
};

/** A client never reads who holds the ticket inside the team: «Recibido», then «En revisión». */
export function clientStatus(ticket: Pick<Ticket, 'status' | 'assigneeMemberId'>): { label: string; tone: BadgeTone } {
  return { label: clientStatusLabel(ticket), tone: CLIENT_TONES[clientStatusView(ticket)] };
}

export function staffStatus(ticket: Pick<Ticket, 'status' | 'assigneeMemberId'>): { label: string; tone: BadgeTone } {
  return { label: statusLabel(ticket), tone: STAFF_TONES[statusView(ticket)] };
}

export function isOpen(ticket: Pick<Ticket, 'status'>): boolean {
  return ticket.status === 'open' || ticket.status === 'pending';
}

/** What a screen reader says for a ticket in the client's list: number, subject, state and last activity. */
export function clientTicketLabel(ticket: Ticket, now = new Date()): string {
  return `Ticket ${ticketNumber(ticket.id).slice(1)}: ${ticket.subject}. ${clientStatus(ticket).label}. Actualizado ${ago(ticket.updatedAt, now)}.`;
}

export { clientStatusView, ticketNumber };

export * from './labels';
