/** «1,5 días», the way the web writes a mean in days; a dash when there is nothing to measure yet. */
export function days(value: number | null): string {
  if (value === null) return '—';
  return `${value.toLocaleString('es-CL', { maximumFractionDigits: 1 })} ${value === 1 ? 'día' : 'días'}`;
}

/** A mean time in hours: «45 min» under an hour, «3,5 h» under two days, then in days. */
export function hours(value: number | null): string {
  if (value === null) return '—';
  if (value < 1) return `${Math.max(1, Math.round(value * 60))} min`;
  if (value < 48) return `${value.toLocaleString('es-CL', { maximumFractionDigits: 1 })} h`;
  return days(Math.round((value / 24) * 10) / 10);
}

export function percent(value: number | null): string {
  return value === null ? '—' : `${Math.round(value)}%`;
}

/** The first day of a period of `length` days ending today, as the server reads it (AAAA-MM-DD). */
export function periodFrom(length: number, now = new Date()): string {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (length - 1));
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
}

export const PERIODS = [
  { days: 7, label: '7 días' },
  { days: 30, label: '30 días' },
  { days: 90, label: '90 días' },
] as const;
