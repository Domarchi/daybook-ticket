import type { PoolClient } from 'pg';
import type { Database } from '../db/database';
import { requireStaff, type AccessContext } from './access';
import { agentMetricRows } from './agent-metrics';
import {
  MONTHLY_TIME_ZONE,
  compliancePercent,
  type MonthlyAgentMetric,
  type MonthlyBalance,
  type MonthlyMetricsQuery,
  type MonthlyMetricsReport,
  type MonthlyScope,
} from './monthly-metrics-model';
import { readInSnapshot } from './metrics-snapshot';
import { ApiError, db } from './server';
import { productionTicketSql } from './test-data';

type Totals = {
  n: number;
  created: number;
  resolutions: number;
  slaMet: number;
  slaBreached: number;
  unattributedResolutions: number;
  loweredPriority: number;
};
type Activity = { n: number; memberId: string; activeDays: number };

/**
 * F6 — Balance mensual y desempeño mensual por agente. Only aggregates leave PostgreSQL, and every statement filters by
 * the context's "ownerId" (also through the tickets it joins). Per month: the rows of getAgentMetrics for that month
 * (the same statement, agentMetricRows), the tickets created, the recorded resolutions and the SLA of those
 * resolutions (frozen outcomes only, `resolvedAt <= dueAt`, as agent-metrics and company-reports), and per person the
 * distinct Santiago days with a reply, an internal note or a status change. No sessions, no inactivity: actions only.
 * Solved tickets without a recorded measurement are coverage, never a number.
 *
 * Who: admin and owner see the team, or one person of the workspace with `memberId`. An agent sees only their own row,
 * always: a memberId they send is ignored (never looked up), and every statement is filtered to them in SQL. One
 * person's month has no team figures (created, unattributed): only their own. No ranking: rows go by name.
 */
export async function getMonthlyMetrics(
  tx: PoolClient,
  access: AccessContext,
  query: MonthlyMetricsQuery,
  now = new Date(),
): Promise<MonthlyMetricsReport> {
  requireStaff(access);
  const { scope, memberId } = await monthlyScope(tx, access, query);
  const includeTests = query.includeTests === true;
  const activity = await monthlyActivity(tx, access.ownerId, query, memberId);
  // Every month in one statement (I-1, F6 r1): the number of statements of this report does not depend on N.
  const perMonth = await agentMetricRows(tx, access, query.periods, memberId);
  const agents: MonthlyAgentMetric[][] = perMonth.map((rows, index) =>
    // Already filtered in SQL; filtered again so that no other person's row can ever leave through this report.
    (memberId === null ? rows : rows.filter(row => row.memberId === memberId)).map(row => ({
      ...row,
      activeDays: activity.get(`${index + 1}:${row.memberId}`) ?? 0,
    })),
  );
  const totals = memberId === null ? await monthlyTotals(tx, access.ownerId, query) : null;
  const historical = (
    await tx.query<{ historicalResolvedWithoutMeasurement: number }>(
      `SELECT count(*)::int AS "historicalResolvedWithoutMeasurement" FROM tickets t
      WHERE t."ownerId"=$1 AND ($2::boolean OR ${productionTicketSql('t')}) AND t.status='resolved'
        AND ($3::text IS NULL OR t."assigneeMemberId"=$3)
        AND NOT EXISTS (SELECT 1 FROM "ticketSlaOutcomes" o WHERE o."ticketId"=t.id AND o."ownerId"=$1)`,
      [access.ownerId, includeTests, memberId],
    )
  ).rows[0];
  const balance = query.periods.map((period, index): MonthlyBalance => {
    const team = totals?.get(index + 1);
    const total = totals ? team : personTotals(agents[index]);
    const slaMet = total?.slaMet ?? 0,
      slaBreached = total?.slaBreached ?? 0;
    return {
      month: period.month,
      from: period.from,
      to: period.to,
      fromInstant: period.fromInstant,
      untilInstant: period.untilInstant,
      created: totals ? (team?.created ?? 0) : null,
      resolutions: total?.resolutions ?? 0,
      slaMet,
      slaBreached,
      slaCompliancePercent: compliancePercent(slaMet, slaBreached),
      unattributedResolutions: totals ? (team?.unattributedResolutions ?? 0) : null,
      loweredPriority: totals ? (team?.loweredPriority ?? 0) : null,
      agents: agents[index],
    };
  });
  return {
    scope,
    memberId,
    from: query.from,
    months: query.months,
    timeZone: MONTHLY_TIME_ZONE,
    includeTests,
    generatedAt: now.toISOString(),
    balance,
    coverage: { historicalResolvedWithoutMeasurement: historical?.historicalResolvedWithoutMeasurement ?? 0 },
  };
}

/**
 * The person a report is about. An agent: themselves, without reading the requested id. An admin with memberId: that
 * person if they belong to this workspace (same answer, 400, for an unknown id and for one of another workspace).
 */
async function monthlyScope(
  tx: PoolClient,
  access: AccessContext,
  query: MonthlyMetricsQuery,
): Promise<{ scope: MonthlyScope; memberId: string | null }> {
  if (access.role === 'agent') return { scope: 'self', memberId: access.member.id };
  if (query.memberId === undefined) return { scope: 'team', memberId: null };
  if (query.memberId === access.member.id) return { scope: 'self', memberId: access.member.id };
  const { rows } = await tx.query<{ id: string }>(
    'SELECT m.id FROM members m WHERE m.id=$1 AND m."ownerId"=$2 AND m."organizationId"=$3',
    [query.memberId, access.ownerId, access.organizationId],
  );
  if (rows.length !== 1) throw new ApiError(400, 'Selecciona una persona de este espacio.');
  return { scope: 'member', memberId: rows[0].id };
}

/** One person's month: the resolutions and SLA of their own row (none when they have no row that month). */
function personTotals(rows: MonthlyAgentMetric[]) {
  const [own] = rows;
  return own ? { resolutions: own.resolutions, slaMet: own.slaMet, slaBreached: own.slaBreached } : undefined;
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
      WHERE t."ownerId"=$1 AND ($4::boolean OR ${productionTicketSql('t')})
        AND t."createdAt">=$5 AND t."createdAt"<$6 GROUP BY b.n
    ), outcomes AS (
      SELECT b.n,count(*)::int AS total,
        count(*) FILTER (WHERE o."resolvedAt"<= o."dueAt")::int AS met,
        count(*) FILTER (WHERE o."resolvedAt"> o."dueAt")::int AS breached,
        count(*) FILTER (WHERE o."actorMemberId" IS NULL)::int AS unattributed,
        count(*) FILTER (WHERE array_position(ARRAY['low','normal','high','urgent'],o."initialPriority") > array_position(ARRAY['low','normal','high','urgent'],o."finalPriority"))::int AS lowered
      FROM "ticketSlaOutcomes" o JOIN tickets t ON t.id=o."ticketId" AND t."ownerId"=o."ownerId"
        JOIN bounds b ON o."resolvedAt">=b.starts_at AND o."resolvedAt"<b.ends_at
      WHERE o."ownerId"=$1 AND ($4::boolean OR ${productionTicketSql('t')})
        AND o."resolvedAt">=$5 AND o."resolvedAt"<$6 GROUP BY b.n
    ) SELECT b.n,COALESCE(c.total,0)::int AS created,COALESCE(o.total,0)::int AS resolutions,
      COALESCE(o.met,0)::int AS "slaMet",COALESCE(o.breached,0)::int AS "slaBreached",
      COALESCE(o.unattributed,0)::int AS "unattributedResolutions",COALESCE(o.lowered,0)::int AS "loweredPriority"
    FROM bounds b LEFT JOIN created c ON c.n=b.n LEFT JOIN outcomes o ON o.n=b.n ORDER BY b.n`,
    // $5 and $6, the whole range (the months are contiguous and ascending): a plain range an index can use.
    [ownerId, starts, untils, query.includeTests === true, starts[0], untils.at(-1)],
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
    ), actions AS (
      SELECT p."authorMemberId" AS member_id,p."createdAt" AS acted_at
      FROM messages p JOIN tickets t ON t.id=p."ticketId" AND t."ownerId"=$1
      WHERE p."ownerId"=$1 AND p.kind IN ('reply','note') AND p."authorRole" IN ('owner','admin','agent')
        AND p."authorMemberId" IS NOT NULL AND ($5::text IS NULL OR p."authorMemberId"=$5)
        AND p."createdAt">=$6 AND p."createdAt"<$7 AND ($4::boolean OR ${productionTicketSql('t')})
      UNION ALL
      SELECT e."actorMemberId",e."createdAt"
      FROM "ticketEvents" e JOIN tickets t ON t.id=e."ticketId" AND t."ownerId"=$1
      WHERE e."ownerId"=$1 AND e.action='status' AND e."actorMemberId" IS NOT NULL
        AND ($5::text IS NULL OR e."actorMemberId"=$5) AND e."createdAt">=$6 AND e."createdAt"<$7
        AND ($4::boolean OR ${productionTicketSql('t')})
    ) SELECT b.n,a.member_id AS "memberId",
      count(DISTINCT (a.acted_at::timestamptz AT TIME ZONE $8::text)::date)::int AS "activeDays"
    FROM actions a JOIN bounds b ON a.acted_at>=b.starts_at AND a.acted_at<b.ends_at GROUP BY b.n,a.member_id`,
    [ownerId, starts, untils, query.includeTests === true, memberId, starts[0], untils.at(-1), MONTHLY_TIME_ZONE],
  );
  return new Map(rows.map(row => [`${Number(row.n)}:${row.memberId}`, Number(row.activeDays)]));
}

/**
 * The route's transaction: a REPEATABLE READ READ ONLY snapshot, so every month is read from the same instant without
 * a lock a ticket write could wait on (lib/metrics-snapshot.ts), and the scope decided with the actor re-read there.
 */
export async function readMonthlyMetrics(
  access: AccessContext,
  query: MonthlyMetricsQuery,
  now = new Date(),
  database: Database = db(),
): Promise<MonthlyMetricsReport> {
  return readInSnapshot(database, access, (tx, fresh) => getMonthlyMetrics(tx, requireStaff(fresh), query, now));
}
