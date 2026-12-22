import type { AccessContext } from './access';
import { getAlertsPage } from './alerts';
import {
  type ElevatedTickets,
  getElevatedTickets,
  getTicketCounts,
  getTicketDepartments,
  getTicketPage,
} from './ticket-search';
import { parseTicketSearch } from './ticket-search-query';

// Keep the initial workspace and automatic updates under the same visibility rules.
// The Resumen's «Prioridad alta» is for the team only: a client's feed keeps exactly its previous fields.
export async function getTicketFeed(access: AccessContext) {
  const team = access.role !== 'client';
  const [ticketPage, ticketCounts, ticketDepartments, alertsPage, elevated] = await Promise.all([
    getTicketPage(access, parseTicketSearch(new URLSearchParams())),
    getTicketCounts(access),
    getTicketDepartments(access),
    getAlertsPage(access),
    team
      ? Promise.all([getElevatedTickets(access), getElevatedTickets(access, { mine: true })])
      : Promise.resolve(null),
  ]);
  const feed: {
    tickets: typeof ticketPage.items;
    messages: never[];
    ticketPage: typeof ticketPage;
    ticketCounts: typeof ticketCounts;
    ticketDepartments: typeof ticketDepartments;
    alerts: typeof alertsPage.items;
    alertsPage: typeof alertsPage;
    elevatedTickets?: ElevatedTickets;
  } = {
    tickets: ticketPage.items,
    messages: [],
    ticketPage,
    ticketCounts,
    ticketDepartments,
    alerts: alertsPage.items,
    alertsPage,
  };
  if (elevated) feed.elevatedTickets = { all: elevated[0], mine: elevated[1] };
  return feed;
}
