const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const two = (value: number) => String(value).padStart(2, '0');
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** `09:14`, in the phone's own time zone. */
export function clock(iso: string): string {
  const date = new Date(iso);
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** `Hoy`, `Ayer` or `28 nov` (with the year when it is not this one). */
export function dayLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days === 0) return 'Hoy';
  if (days === 1) return 'Ayer';
  const base = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? base : `${base} ${date.getFullYear()}`;
}

/** When something last happened, in the words a person would use: `hace 20 min`, `Ayer, 17:42`, `28 nov`. */
export function ago(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const day = dayLabel(iso, now);
  if (day === 'Hoy') return `hace ${Math.floor(minutes / 60)} h`;
  if (day === 'Ayer') return `Ayer, ${clock(iso)}`;
  return day;
}

/** A calendar date the server sends as `YYYY-MM-DD`: `6 de diciembre`. */
export function longDate(day: string): string {
  const [, month, date] = day.split('-').map(Number);
  const names = [
    'enero',
    'febrero',
    'marzo',
    'abril',
    'mayo',
    'junio',
    'julio',
    'agosto',
    'septiembre',
    'octubre',
    'noviembre',
    'diciembre',
  ];
  return `${date} de ${names[month - 1] ?? ''}`;
}

/**
 * When a ticket's answer is due, as the support team reads it: `Vence en 40 min`, `Vence mañana, 12:00`,
 * `Vencido hace 2 h`. `urgent` marks what is late or has under an hour left.
 */
export function due(iso: string, now = new Date()): { text: string; urgent: boolean } {
  const date = new Date(iso);
  const minutes = Math.round((date.getTime() - now.getTime()) / 60_000);
  if (minutes < 0) {
    const late = -minutes;
    const text =
      late < 60 ? `${late} min` : late < 1440 ? `${Math.floor(late / 60)} h` : `${Math.floor(late / 1440)} d`;
    return { text: `Vencido hace ${text}`, urgent: true };
  }
  if (minutes < 60) return { text: `Vence en ${Math.max(minutes, 1)} min`, urgent: true };
  const days = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
  if (days === 0) return { text: `Vence en ${Math.floor(minutes / 60)} h`, urgent: false };
  if (days === 1) return { text: `Vence mañana, ${clock(iso)}`, urgent: false };
  return { text: `Vence el ${date.getDate()} ${MONTHS[date.getMonth()]}`, urgent: false };
}
