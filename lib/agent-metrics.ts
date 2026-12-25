import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AccessContext } from './access';
import { requireAdmin } from './access';
import { ApiError } from './server';
import { METRICS_TIME_ZONE, type AgentMetric, type AgentMetricsReport, type MetricsQuery } from './agent-metrics-model';
import { productionTicketSql } from './test-data';
import { activeSql } from './ticket-status';
import type { TicketPriority } from './types';

export interface SlaOutcomeInput {
  ownerId: string;
  ticketId: number;
  actorMemberId: string | null;
  startedAt: string | null;
  dueAt: string;
  resolvedAt: string;
  customerCompanyId: string | null;
  policySnapshot: string | null;
  /** F2 (0024): the priority at creation and the one in force when resolved. Optional: NULL when unknown. */
  initialPriority?: TicketPriority | null;
  finalPriority?: TicketPriority | null;
}
const OUTCOME_PRIORITIES: readonly (string | null)[] = ['low', 'normal', 'high', 'urgent', null];

/** Call once inside the same transaction as an actual transition to resolved.
 * The deadline is frozen here; a later priority, company or calendar edit cannot
 * rewrite a completed measurement. Historical resolutions are never backfilled.
 */
export async function recordSlaOutcome(tx: PoolClient, input: SlaOutcomeInput): Promise<string> {
  const resolved = Date.parse(input.resolvedAt),
    due = Date.parse(input.dueAt);
  const start = input.startedAt ? Date.parse(input.startedAt) : null;
  if (
    !Number.isFinite(resolved) ||
    !Number.isFinite(due) ||
    (start !== null && (!Number.isFinite(start) || start > resolved)) ||
    !OUTCOME_PRIORITIES.includes(input.initialPriority ?? null) ||
    !OUTCOME_PRIORITIES.includes(input.finalPriority ?? null)
  )
    throw new ApiError(400, 'La medición del plazo no es válida.');
  const saved = await tx.query(
    `INSERT INTO "ticketSlaOutcomes"
    (id,"ownerId","ticketId","actorMemberId","startedAt","dueAt","resolvedAt","customerCompanyId","policySnapshot","initialPriority","finalPriority")
    SELECT $1,$2,t.id,$4,$5,$6,$7,$8,$9,$10,$11 FROM tickets t WHERE t.id=$3 AND t."ownerId"=$2
      AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM members m WHERE m.id=$4 AND m."ownerId"=$2 AND m.status='active' AND m.role IN ('owner','admin','agent')))
      AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM "customerCompanies" c WHERE c.id=$8 AND c."ownerId"=$2))
    RETURNING id`,
    [
      randomUUID(),
      input.ownerId,
      input.ticketId,
      input.actorMemberId,
      input.startedAt,
      input.dueAt,
      input.resolvedAt,
      input.customerCompanyId,
      input.policySnapshot,
      input.initialPriority ?? null,
      input.finalPriority ?? null,
    ],
  );
  if (saved.rowCount !== 1) throw new ApiError(400, 'No se pudo vincular la medición al ticket y al equipo correctos.');
  return saved.rows[0].id as string;
}

/** Only aggregates leave PostgreSQL. Current workload is deliberately independent
 * of the chosen historical period. Completion metrics use outcome snapshots;
 * response metrics use immutable public-message author roles, never note text.
 */
export async function getAgentMetrics(
  tx: PoolClient,
  access: AccessContext,
  period: MetricsQuery,
  now = new Date(),
): Promise<AgentMetricsReport> {
  requireAdmin(access);
  if (period.companyId) {
    // No FOR SHARE: the route reads in a READ ONLY snapshot (lib/metrics-snapshot.ts), where the company and every
    // figure below come from the same instant; PostgreSQL refuses row locks in a read-only transaction.
    const company = await tx.query(
      'SELECT id FROM "customerCompanies" WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3',
      [period.companyId, access.ownerId, access.organizationId],
    );
    if (!company.rowCount) throw new ApiError(400, 'Selecciona una empresa de este espacio.');
  }
  const [rows] = await agentMetricRows(tx, access, [period], null);
  const values = [
    access.ownerId,
    access.organizationId,
    period.fromInstant,
    period.untilInstant,
    period.companyId,
    period.includeTests === true,
  ];
  const coverage = (
    await tx.query<AgentMetricsReport['coverage']>(
      `WITH scoped AS (
      SELECT t.id,t."createdAt",t.status FROM tickets t WHERE ($6::boolean OR ${productionTicketSql('t')}) AND t."ownerId"=$1 AND ($5::text IS NULL OR "customerCompanyId"=$5)
        AND EXISTS (SELECT 1 FROM organizations WHERE "ownerId"=$1 AND id=$2)
    ), first_replies AS (
      SELECT DISTINCT ON (p."ticketId") p."ticketId",p."authorMemberId",p."authorRole",p."createdAt"
      FROM messages p JOIN scoped t ON t.id=p."ticketId" WHERE p."ownerId"=$1 AND p.kind='reply'
        AND p."authorRole" IS DISTINCT FROM 'client' AND p."createdAt">=t."createdAt"
      ORDER BY p."ticketId",p."createdAt",p.id
    ) SELECT
      (SELECT count(*)::int FROM messages p JOIN scoped t ON t.id=p."ticketId" WHERE p."ownerId"=$1 AND p.kind='reply'
        AND (COALESCE(p."authorRole",'') NOT IN ('client','owner','admin','agent') OR (p."authorRole" IN ('owner','admin','agent') AND p."authorMemberId" IS NULL)) AND p."createdAt">=$3 AND p."createdAt"<$4) AS "unknownPublicReplies",
      (SELECT count(*)::int FROM first_replies WHERE (COALESCE("authorRole",'') NOT IN ('owner','admin','agent') OR "authorMemberId" IS NULL) AND "createdAt">=$3 AND "createdAt"<$4) AS "unknownFirstResponseTickets",
      (SELECT count(*)::int FROM "ticketSlaOutcomes" o JOIN tickets t ON t.id=o."ticketId" AND t."ownerId"=o."ownerId" WHERE o."ownerId"=$1 AND ($6::boolean OR ${productionTicketSql('t')}) AND o."actorMemberId" IS NULL
        AND ($5::text IS NULL OR o."customerCompanyId"=$5) AND o."resolvedAt">=$3 AND o."resolvedAt"<$4) AS "unattributedResolutions",
      (SELECT count(*)::int FROM scoped t WHERE t.status='resolved' AND NOT EXISTS (SELECT 1 FROM "ticketSlaOutcomes" o WHERE o."ticketId"=t.id AND o."ownerId"=$1)) AS "historicalResolvedWithoutMeasurement"`,
      values,
    )
  ).rows[0];
  return { period: { ...period, timeZone: METRICS_TIME_ZONE }, generatedAt: now.toISOString(), agents: rows, coverage };
}

/**
 * The per-member rows of getAgentMetrics, for one period or for several at once, in ONE statement whatever their
 * number: getAgentMetrics asks for [period] and the monthly balance (lib/monthly-metrics.ts) for its N months, so a
 * month there squares with getAgentMetrics for that month by construction. Returns one list per period, in order. The
 * periods must share their filters (company, tests); only their bounds differ. The caller has already decided who may
 * read what: `memberId` narrows the rows to one person (an agent's own row); null keeps the whole team, as
 * getAgentMetrics does. Access is checked by the callers, never here.
 *
 * I-1 (revisión F6 r1), without changing what is counted:
 * - `span` is [first start, last end). Public replies are read only inside it, then each one goes to its period.
 * - A first reply is still the first non-client public reply of the ticket at or after its creation, over its whole
 *   history: a ticket created before the span counts in the month its first reply falls in. Only the tickets with
 *   such a reply inside the span can have their first one there (the candidates); for them, the replies before the
 *   span are still read (the margin), so an earlier first reply keeps a later one from counting. Replies after the
 *   span cannot be first in it, so they are not read.
 * - The current workload is the same for every period and is read once.
 */
export async function agentMetricRows(
  tx: PoolClient,
  access: Pick<AccessContext, 'ownerId' | 'organizationId'>,
  periods: readonly MetricsQuery[],
  memberId: string | null,
): Promise<AgentMetric[][]> {
  const [first] = periods;
  if (!first) return [];
  const companyId = first.companyId ?? null,
    includeTests = first.includeTests === true;
  const sameFilters = (period: MetricsQuery) =>
    (period.companyId ?? null) === companyId && (period.includeTests === true) === includeTests;
  if (!periods.every(sameFilters)) throw new Error('Todos los períodos usan los mismos filtros.');
  const values = [
    access.ownerId,
    access.organizationId,
    periods.map(period => period.fromInstant),
    periods.map(period => period.untilInstant),
    companyId,
    includeTests,
    memberId,
  ];
  const { rows } = await tx.query<AgentMetric & { n: number }>(
    `WITH bounds AS (
      SELECT b.n::int AS n,b.starts_at,b.ends_at FROM unnest($3::text[],$4::text[]) WITH ORDINALITY AS b(starts_at,ends_at,n)
    ), span AS (
      SELECT min(starts_at) AS starts_at,max(ends_at) AS ends_at FROM bounds
    ), workload AS (
      SELECT t."assigneeMemberId" AS member_id,count(*)::int AS open FROM tickets t
      WHERE ($6::boolean OR ${productionTicketSql('t')}) AND t."ownerId"=$1 AND ($5::text IS NULL OR t."customerCompanyId"=$5)
        AND ${activeSql('t.status')} AND t."assigneeMemberId" IS NOT NULL GROUP BY t."assigneeMemberId"
    ), span_replies AS (
      SELECT p."ticketId",p."authorMemberId",p."authorRole",p."createdAt",t."createdAt" AS "ticketCreatedAt"
      FROM messages p JOIN tickets t ON t.id=p."ticketId" AND t."ownerId"=$1 CROSS JOIN span s
      WHERE p."ownerId"=$1 AND p.kind='reply' AND p."createdAt">=s.starts_at AND p."createdAt"<s.ends_at
        AND ($6::boolean OR ${productionTicketSql('t')}) AND ($5::text IS NULL OR t."customerCompanyId"=$5)
    ), first_replies AS (
      SELECT DISTINCT ON (p."ticketId") p."ticketId",p."authorMemberId",p."authorRole",p."createdAt",t."createdAt" AS "ticketCreatedAt"
      FROM messages p JOIN tickets t ON t.id=p."ticketId" AND t."ownerId"=$1 CROSS JOIN span s
      WHERE p."ownerId"=$1 AND p.kind='reply' AND p."authorRole" IS DISTINCT FROM 'client'
        AND p."createdAt">=t."createdAt" AND p."createdAt"<s.ends_at
        AND p."ticketId" IN (SELECT c."ticketId" FROM span_replies c
          WHERE c."authorRole" IS DISTINCT FROM 'client' AND c."createdAt">=c."ticketCreatedAt")
      ORDER BY p."ticketId",p."createdAt",p.id
    ), replies AS (
      SELECT b.n,p."authorMemberId" AS member_id,count(*)::int AS total
      FROM span_replies p JOIN bounds b ON p."createdAt">=b.starts_at AND p."createdAt"<b.ends_at
      WHERE p."authorRole" IN ('owner','admin','agent') AND p."authorMemberId" IS NOT NULL
        AND ($7::text IS NULL OR p."authorMemberId"=$7)
      GROUP BY b.n,p."authorMemberId"
    ), response AS (
      SELECT b.n,f."authorMemberId" AS member_id,count(*)::int AS total,
        avg(EXTRACT(EPOCH FROM (f."createdAt"::timestamptz-f."ticketCreatedAt"::timestamptz))/3600)::float8 AS hours
      FROM first_replies f JOIN bounds b ON f."createdAt">=b.starts_at AND f."createdAt"<b.ends_at
      WHERE f."authorRole" IN ('owner','admin','agent') AND f."authorMemberId" IS NOT NULL
        AND ($7::text IS NULL OR f."authorMemberId"=$7)
      GROUP BY b.n,f."authorMemberId"
    ), resolution AS (
      SELECT b.n,o."actorMemberId" AS member_id,count(*)::int AS total,count(o."startedAt")::int AS measured,
        avg(EXTRACT(EPOCH FROM (o."resolvedAt"::timestamptz-o."startedAt"::timestamptz))/3600)::float8 AS hours,
        count(*) FILTER (WHERE o."resolvedAt"<= o."dueAt")::int AS met,
        count(*) FILTER (WHERE o."resolvedAt"> o."dueAt")::int AS breached
      FROM "ticketSlaOutcomes" o JOIN tickets t ON t.id=o."ticketId" AND t."ownerId"=o."ownerId"
        JOIN bounds b ON o."resolvedAt">=b.starts_at AND o."resolvedAt"<b.ends_at
      WHERE o."ownerId"=$1 AND ($6::boolean OR ${productionTicketSql('t')}) AND ($5::text IS NULL OR o."customerCompanyId"=$5)
        AND ($7::text IS NULL OR o."actorMemberId"=$7)
      GROUP BY b.n,o."actorMemberId"
    ) SELECT b.n,m.id AS "memberId",m.name,m.role,m.status,
      COALESCE(w.open,0)::int AS "currentOpen",
      COALESCE(p.total,0)::int AS "publicReplies",COALESCE(f.total,0)::int AS "firstResponseCount",f.hours AS "averageFirstResponseHours",
      COALESCE(r.total,0)::int AS resolutions,COALESCE(r.measured,0)::int AS "measurableResolutions",r.hours AS "averageResolutionHours",
      COALESCE(r.met,0)::int AS "slaMet",COALESCE(r.breached,0)::int AS "slaBreached",
      CASE WHEN r.total>0 THEN 100.0*r.met/r.total ELSE NULL END::float8 AS "slaCompliancePercent"
    FROM bounds b CROSS JOIN members m LEFT JOIN workload w ON w.member_id=m.id
      LEFT JOIN replies p ON p.n=b.n AND p.member_id=m.id
      LEFT JOIN response f ON f.n=b.n AND f.member_id=m.id
      LEFT JOIN resolution r ON r.n=b.n AND r.member_id=m.id
    WHERE m."ownerId"=$1 AND m."organizationId"=$2
      AND (m.role IN ('owner','admin','agent') OR p.total>0 OR f.total>0 OR r.total>0)
      AND ($7::text IS NULL OR m.id=$7)
    ORDER BY b.n,m.name COLLATE "C",m.id`,
    values,
  );
  // The month index stays here: each list holds exactly the rows getAgentMetrics returns for that period.
  const byPeriod: AgentMetric[][] = periods.map(() => []);
  for (const { n, ...metric } of rows) byPeriod[Number(n) - 1]?.push(metric);
  return byPeriod;
}
