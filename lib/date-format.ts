/**
 * The one way Daybook Ticket writes a date or a time: in mainland Chile's time (the desk's hour, not the
 * browser's or the server's) and with a 24-hour clock, «14:05», never «2:05 p. m.». Every screen, export and
 * message uses these helpers, so the same moment reads the same everywhere.
 */
export const DAYBOOK_TIME_ZONE = 'America/Santiago';

/** «2 dic 2026, 14:05» (default), «2 dic, 14:05», «02-12-2026, 14:05» or «2 de diciembre de 2026 a las 14:05». */
export type DateTimeStyle = 'medium' | 'compact' | 'numeric' | 'long';
/** «2 dic 2026» (default), «02-12-2026» or «2 de diciembre de 2026». */
export type DateStyle = 'medium' | 'numeric' | 'long';

const DATE_PARTS: Record<DateTimeStyle, Intl.DateTimeFormatOptions> = {
  medium: { day: 'numeric', month: 'short', year: 'numeric' },
  compact: { day: 'numeric', month: 'short' },
  numeric: { day: '2-digit', month: '2-digit', year: 'numeric' },
  long: { day: 'numeric', month: 'long', year: 'numeric' },
};
const TIME_PARTS: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(key: string, options: Intl.DateTimeFormatOptions) {
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat('es-CL', { timeZone: DAYBOOK_TIME_ZONE, ...options });
    formatters.set(key, found);
  }
  return found;
}

function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** A moment with its date and time. An absent or invalid value gives an empty string. */
export function formatDateTime(value: string | number | Date | null | undefined, style: DateTimeStyle = 'medium') {
  const date = toDate(value);
  return date ? formatter(`datetime:${style}`, { ...DATE_PARTS[style], ...TIME_PARTS }).format(date) : '';
}

/** Only the day of a moment, as it falls in Chile. */
export function formatDate(value: string | number | Date | null | undefined, style: DateStyle = 'medium') {
  const date = toDate(value);
  return date ? formatter(`date:${style}`, DATE_PARTS[style]).format(date) : '';
}

/** Only the hour of a moment, «14:05». */
export function formatTime(value: string | number | Date | null | undefined) {
  const date = toDate(value);
  return date ? formatter('time', TIME_PARTS).format(date) : '';
}

/** «02-12-2026 14:05»: what a spreadsheet set to Chilean Spanish reads as a date and time. */
export function spreadsheetDateTime(value: string | number | Date | null | undefined) {
  const date = toDate(value);
  if (!date) return '';
  const parts = Object.fromEntries(
    formatter('spreadsheet', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      ...TIME_PARTS,
    })
      .formatToParts(date)
      .map(part => [part.type, part.value]),
  );
  return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute}`;
}
