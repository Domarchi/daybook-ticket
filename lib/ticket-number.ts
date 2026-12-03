/**
 * The number of a ticket as people see it: always four digits with a hash, `#0042`. Longer numbers keep every
 * digit (`#12345`). The talón, the lists, the alerts, the automations and the reports all use this one format.
 */
export function ticketDigits(id: number): string {
  return String(Math.trunc(Math.abs(id))).padStart(4, '0');
}

export function ticketNumber(id: number): string {
  return `#${ticketDigits(id)}`;
}
