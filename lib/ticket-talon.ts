import { isFinished } from './ticket-status';

/**
 * Data for the talón drawings (app/talon.tsx): which ticket was attended last and how long a ticket has been open.
 * Pure, so the drawings never guess: without a finished ticket there is no «Último atendido» line.
 */

/** The finished (solved or closed) ticket that changed last, or null when none of the given tickets is finished. */
export function lastAttendedId(tickets: readonly { id: number; status: string; updatedAt: string }[]): number | null {
  let best: { id: number; at: number } | null = null;
  for (const ticket of tickets) {
    if (!isFinished(ticket.status)) continue;
    const at = Date.parse(ticket.updatedAt);
    if (!Number.isFinite(at)) continue;
    if (!best || at > best.at || (at === best.at && ticket.id > best.id)) best = { id: ticket.id, at };
  }
  return best?.id ?? null;
}

/** Time between two moments, short: «12 min», «3 h 20 min», «2 d 4 h». Under a minute is «menos de 1 min». */
export function elapsedLabel(fromIso: string, now: number): string {
  const from = Date.parse(fromIso);
  if (!Number.isFinite(from)) return '';
  const minutes = Math.max(0, Math.floor((now - from) / 60_000));
  if (minutes < 1) return 'menos de 1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest ? `${hours} h ${rest} min` : `${hours} h`;
  }
  const days = Math.floor(hours / 24),
    restHours = hours % 24;
  return restHours ? `${days} d ${restHours} h` : `${days} d`;
}
