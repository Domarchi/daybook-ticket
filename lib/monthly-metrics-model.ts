import {
  METRICS_TIME_ZONE,
  MetricsQueryError,
  metricsDate,
  parseMetricsQuery,
  type AgentMetric,
  type MetricsQuery,
} from './agent-metrics-model';

/**
 * F6 — Balance mensual y desempeño mensual por agente. Pure part, shared by the server and the screens: which months
 * a request covers and the shape of the answer. A month is a civil month of Santiago (METRICS_TIME_ZONE, the zone of
 * agent metrics and company reports; a workspace has no zone of its own yet) and each one is built with
 * parseMetricsQuery, so it is exactly the period filter getAgentMetrics would use for that month.
 */
export const MONTHLY_DEFAULT_MONTHS = 6;
export const MONTHLY_MAX_MONTHS = 12;
export const MONTHLY_TIME_ZONE = METRICS_TIME_ZONE;
const MONTH = /^20\d{2}-(?:0[1-9]|1[0-2])$/;
const MONTHS = /^(?:[1-9]|1[0-2])$/;
const MEMBER_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * Who a report is about. `team`: every person of the workspace (admin and owner only). `member`: one person an admin
 * chose. `self`: the person asking. An agent always gets `self`, whatever memberId they send.
 */
export type MonthlyScope = 'team' | 'member' | 'self';

export interface MonthlyPeriod extends MetricsQuery {
  /** YYYY-MM, civil month in Santiago. */
  month: string;
}
export interface MonthlyMetricsQuery {
  from: string;
  months: number;
  includeTests?: boolean;
  /** One person (admins only; ignored for an agent, who always sees themselves). */
  memberId?: string;
  periods: MonthlyPeriod[];
}

/** One of AgentMetric's rows for a month, plus the local days on which that person did something. */
export interface MonthlyAgentMetric extends AgentMetric {
  /** Distinct Santiago days with at least one reply, internal note or status change by this person. */
  activeDays: number;
}
export interface MonthlyBalance {
  month: string;
  from: string;
  to: string;
  fromInstant: string;
  untilInstant: string;
  /** Tickets created in the month in the workspace; null when the report is about one person (not theirs to see). */
  created: number | null;
  /**
   * Recorded resolutions in the month (frozen SLA outcomes; a reopened ticket can resolve twice), with their SLA. For
   * one person, those they resolved: the same figures as their row.
   */
  resolutions: number;
  slaMet: number;
  slaBreached: number;
  slaCompliancePercent: number | null;
  /** Recorded resolutions without an author (removed account), in no person's row; null for one person. */
  unattributedResolutions: number | null;
  /**
   * F2: recorded resolutions in the month whose priority when solved was lower than the one they were created with
   * (ticketSlaOutcomes initialPriority > finalPriority; outcomes before migration 0024 have neither and do not count).
   * A team figure, for the administration: null for one person.
   */
  loweredPriority: number | null;
  agents: MonthlyAgentMetric[];
}
export interface MonthlyMetricsReport {
  scope: MonthlyScope;
  /** The person of a `member` or `self` report; null for the team. */
  memberId: string | null;
  from: string;
  months: number;
  timeZone: string;
  includeTests: boolean;
  generatedAt: string;
  balance: MonthlyBalance[];
  coverage: {
    /**
     * Solved tickets with no recorded measurement (resolved before SLA outcomes existed): reported, never guessed. For
     * one person, those assigned to them (who solved them was not recorded).
     */
    historicalResolvedWithoutMeasurement: number;
  };
}

/** `month` moved by `delta` months (YYYY-MM). */
export function shiftMonth(month: string, delta: number): string {
  const [year, value] = month.split('-').map(Number);
  const index = year * 12 + (value - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}
function lastDayOf(month: string): string {
  const [year, value] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(year, value, 0)).getUTCDate()).padStart(2, '0')}`;
}

/**
 * `from=YYYY-MM` (first month; by default the one that makes `months` end in the running month) and `months=1..12`
 * (6 by default). No future month; the running month ends today. Anything else is refused, never ignored.
 */
export function parseMonthlyMetricsQuery(params: URLSearchParams, now = new Date()): MonthlyMetricsQuery {
  for (const key of params.keys())
    if (!['from', 'months', 'includeTests', 'memberId'].includes(key) || params.getAll(key).length !== 1)
      throw new MetricsQueryError('Los filtros del balance mensual no son válidos.');
  const today = metricsDate(now),
    current = today.slice(0, 7);
  const rawMonths = params.get('months');
  if (rawMonths !== null && !MONTHS.test(rawMonths)) throw new MetricsQueryError('Elige entre 1 y 12 meses.');
  const months = rawMonths === null ? MONTHLY_DEFAULT_MONTHS : Number(rawMonths);
  const rawFrom = params.get('from');
  if (rawFrom !== null && !MONTH.test(rawFrom))
    throw new MetricsQueryError('Indica el mes de inicio con el formato año-mes, por ejemplo 2026-07.');
  const from = rawFrom ?? shiftMonth(current, 1 - months);
  if (shiftMonth(from, months - 1) > current) throw new MetricsQueryError('El balance no puede incluir meses futuros.');
  const includeTests = params.get('includeTests');
  if (includeTests !== null && !['true', 'false'].includes(includeTests))
    throw new MetricsQueryError('El filtro de pruebas no es válido.');
  const memberId = params.get('memberId');
  if (memberId !== null && !MEMBER_ID.test(memberId)) throw new MetricsQueryError('Selecciona una persona válida.');
  const periods = Array.from({ length: months }, (_, index) => {
    const month = shiftMonth(from, index),
      last = lastDayOf(month);
    const filters = new URLSearchParams({ from: `${month}-01`, to: last > today ? today : last });
    if (includeTests !== null) filters.set('includeTests', includeTests);
    return { month, ...parseMetricsQuery(filters, now) };
  });
  return {
    from,
    months,
    ...(includeTests !== null ? { includeTests: includeTests === 'true' } : {}),
    ...(memberId !== null ? { memberId } : {}),
    periods,
  };
}

/**
 * Which month an instant belongs to, comparing ISO text exactly as the SQL does (`>= fromInstant AND < untilInstant`);
 * -1 outside the range.
 */
export function periodIndexOf(periods: Pick<MetricsQuery, 'fromInstant' | 'untilInstant'>[], instant: string): number {
  return periods.findIndex(period => instant >= period.fromInstant && instant < period.untilInstant);
}

export function compliancePercent(met: number, breached: number): number | null {
  return met + breached > 0 ? (100 * met) / (met + breached) : null;
}
