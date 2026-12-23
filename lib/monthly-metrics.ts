import type { PoolClient } from 'pg';
import type { Database } from '../db/database';
import { requireAdmin, type AccessContext } from './access';
import { agentMetricRows } from './agent-metrics';
import {
  MONTHLY_TIME_ZONE,
  compliancePercent,
  type MonthlyAgentMetric,
  type MonthlyBalance,
  type MonthlyMetricsQuery,
  type MonthlyMetricsReport,
} from './monthly-metrics-model';
import { db } from './server';
import { productionTicketSql } from './test-data';
import { lockAccess } from './ticket-mutations';
import { acquireTicketWorkLock } from './work-lock';

type Totals = {
  n: number;
  created: number;
  resolutions: number;
  slaMet: number;
  slaBreached: number;
  unattributedResolutions: number;
};
type Activity = { n: number; memberId: string; activeDays: number };

/**
 * F6 — Balance mensual y desempeño mensual por agente. Only aggregates leave PostgreSQL, and every statement filters by
 * the context's "ownerId" (also through the tickets it joins). Per month: the rows of getAgentMetrics for that month
 * (the same statement, agentMetricRows), the tickets created, the recorded resolutions and the SLA of those
 * resolutions (frozen outcomes only, `resolvedAt <= dueAt`, as agent-metrics and company-reports), and per person the
 * distinct Santiago days with a reply, an internal note or a status change. No sessions, no inactivity: actions only.
 * Solved tickets without a recorded measurement are coverage, never a number.
 */
export async function getMonthlyMetrics(
  tx: PoolClient,
  access: AccessContext,
  query: MonthlyMetricsQuery,
  now = new Date(),
): Promise<MonthlyMetricsReport> {
  requireAdmin(access);
  const includeTests = query.includeTests === true;
  const agents: MonthlyAgentMetric[][] = [];
  const activity = await monthlyActivity(tx, access.ownerId, query, null);
  for (const [index, period] of query.periods.entries()) {
    const rows = await agentMetricRows(tx, access, period, null);
    agents.push(rows.map(row => ({ ...row, activeDays: activity.get(`${index + 1}:${row.memberId}`) ?? 0 })));
  }
  const totals = await monthlyTotals(tx, access.ownerId, query);
  const historical = (
    await tx.query<{ historicalResolvedWithoutMeasurement: number }>(
      `SELECT count(*)::int AS "historicalResolvedWithoutMeasurement" FROM tickets t
      WHERE t."ownerId"=$1 AND ($2::boolean OR ${productionTicketSql('t')}) AND t.status='resolved'
        AND NOT EXISTS (SELECT 1 FROM "ticketSlaOutcomes" o WHERE o."ticketId"=t.id AND o."ownerId"=$1)`,
      [access.ownerId, includeTests],
    )
  ).rows[0];
  const balance = query.periods.map((period, index): MonthlyBalance => {
    const total = totals.get(index + 1);
    const slaMet = total?.slaMet ?? 0,
      slaBreached = total?.slaBreached ?? 0;
    return {
      month: period.month,
      from: period.from,
      to: period.to,
      fromInstant: period.fromInstant,
      untilInstant: period.untilInstant,
      created: total?.created ?? 0,
      resolutions: total?.resolutions ?? 0,
      slaMet,
      slaBreached,
      slaCompliancePercent: compliancePercent(slaMet, slaBreached),
      unattributedResolutions: total?.unattributedResolutions ?? 0,
      agents: agents[index],
    };
  });
  return {
    scope: 'team',
    from: query.from,
    months: query.months,
    timeZone: MONTHLY_TIME_ZONE,
    includeTests,
    generatedAt: now.toISOString(),
    balance,
    coverage: { historicalResolvedWithoutMeasurement: historical?.historicalResolvedWithoutMeasurement ?? 0 },
  };
}

/** Month bounds as two parallel text arrays: compared as ISO text, like getAgentMetrics compares its period. */
function bounds(query: MonthlyMetricsQuery) {
  return [query.periods.map(period => period.fromInstant), query.periods.map(period => period.untilInstant)];
}

/** Created tickets and recorded resolutions per month (1-based `n`), with the test filter of the metrics. */
async function monthlyTotals(tx: PoolClient, ownerId: string, query: MonthlyMetricsQuery) {
  const [starts, untils] = bounds(query);
  const { rows } = await tx.query<Totals>(
    `WITH bounds AS (
      SELECT b.n::int AS n,b.starts_at,b.ends_at FROM unnest($2::text[],$3::text[]) WITH ORDINALITY AS b(starts_at,ends_at,n)
    ), created AS (
      SELECT b.n,count(*)::int AS total FROM tickets t JOIN bounds b ON t."createdAt">=b.starts_at AND t."createdAt"<b.ends_at
      WHERE t."ownerId"=$1 AND ($4::boolean OR ${productionTicketSql('t')}) GROUP BY b.n
    ), outcomes AS (
      SELECT b.n,count(*)::int AS total,
        count(*) FILTER (WHERE o."resolvedAt"<= o."dueAt")::int AS met,
        count(*) FILTER (WHERE o."resolvedAt"> o."dueAt")::int AS breached,
        count(*) FILTER (WHERE o."actorMemberId" IS NULL)::int AS unattributed
      FROM "ticketSlaOutcomes" o JOIN tickets t ON t.id=o."ticketId" AND t."ownerId"=o."ownerId"
        JOIN bounds b ON o."resolvedAt">=b.starts_at AND o."resolvedAt"<b.ends_at
      WHERE o."ownerId"=$1 AND ($4::boolean OR ${productionTicketSql('t')}) GROUP BY b.n
    ) SELECT b.n,COALESCE(c.total,0)::int AS created,COALESCE(o.total,0)::int AS resolutions,
      COALESCE(o.met,0)::int AS "slaMet",COALESCE(o.breached,0)::int AS "slaBreached",
      COALESCE(o.unattributed,0)::int AS "unattributedResolutions"
    FROM bounds b LEFT JOIN created c ON c.n=b.n LEFT JOIN outcomes o ON o.n=b.n ORDER BY b.n`,
    [ownerId, starts, untils, query.includeTests === true],
  );
  return new Map(rows.map(row => [Number(row.n), row]));
}

/**
 * «Días con actividad»: per month and person, the distinct Santiago dates of their public replies and internal notes
 * (messages."authorMemberId", written as a member of the team) and of the status changes they made
 * (ticketEvents."actorMemberId", action 'status'). Key: `${n}:${memberId}`.
 */
async function monthlyActivity(tx: PoolClient, ownerId: string, query: MonthlyMetricsQuery, memberId: string | null) {
  const [starts, untils] = bounds(query);
  const { rows } = await tx.query<Activity>(
    `WITH bounds AS (
      SELECT b.n::int AS n,b.starts_at,b.ends_at FROM unnest($2::text[],$3::text[]) WITH ORDINALITY AS b(starts_at,ends_at,n)
    ), scoped AS (
      SELECT t.id FROM tickets t WHERE t."ownerId"=$1 AND ($4::boolean OR ${productionTicketSql('t')})
    ), actions AS (
      SELECT p."authorMemberId" AS member_id,p."createdAt" AS acted_at FROM messages p JOIN scoped t ON t.id=p."ticketId"
      WHERE p."ownerId"=$1 AND p.kind IN ('reply','note') AND p."authorRole" IN ('owner','admin','agent')
        AND p."authorMemberId" IS NOT NULL AND ($5::text IS NULL OR p."authorMemberId"=$5)
        AND p."createdAt">=$6 AND p."createdAt"<$7
      UNION ALL
      SELECT e."actorMemberId",e."createdAt" FROM "ticketEvents" e JOIN scoped t ON t.id=e."ticketId"
      WHERE e."ownerId"=$1 AND e.action='status' AND e."actorMemberId" IS NOT NULL
        AND ($5::text IS NULL OR e."actorMemberId"=$5) AND e."createdAt">=$6 AND e."createdAt"<$7
    ) SELECT b.n,a.member_id AS "memberId",
      count(DISTINCT (a.acted_at::timestamptz AT TIME ZONE $8::text)::date)::int AS "activeDays"
    FROM actions a JOIN bounds b ON a.acted_at>=b.starts_at AND a.acted_at<b.ends_at GROUP BY b.n,a.member_id`,
    [ownerId, starts, untils, query.includeTests === true, memberId, starts[0], untils.at(-1), MONTHLY_TIME_ZONE],
  );
  return new Map(rows.map(row => [`${Number(row.n)}:${row.memberId}`, Number(row.activeDays)]));
}

/** The route's transaction: the ticket work lock (a consistent snapshot of every month) and the access re-read. */
export async function readMonthlyMetrics(
  access: AccessContext,
  query: MonthlyMetricsQuery,
  now = new Date(),
  database: Database = db(),
): Promise<MonthlyMetricsReport> {
  return database.transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = requireAdmin(await lockAccess(tx, access));
    return getMonthlyMetrics(tx, fresh, query, now);
  });
}
