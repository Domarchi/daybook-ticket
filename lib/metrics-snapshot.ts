import type { PoolClient } from 'pg';
import type { Database } from '../db/database';
import { requireAdmin, type AccessContext } from './access';
import { getAgentMetrics } from './agent-metrics';
import type { AgentMetricsReport, MetricsQuery } from './agent-metrics-model';
import { db } from './server';
import { snapshotAccess } from './ticket-mutations';

/**
 * I-1 (revisión F6 r1). The metrics reads (GET /api/metrics/agents and /api/metrics/monthly) run in one
 * REPEATABLE READ READ ONLY transaction and take no lock at all: not the ticket work lock every ticket write takes,
 * not a row lock, not the shared advisory locks of lockAccess. A writer never waits for them.
 *
 * Why this keeps what the work lock gave: under REPEATABLE READ every statement of the transaction sees the one
 * snapshot taken at its first statement (the actor re-read). So all the months, the totals, the coverage and the
 * actor's role come from the same committed instant, and a write that commits meanwhile is in none of them or, if it
 * committed before, in all of them. The lock bought that by making writers wait; the snapshot gets it without. A
 * read-only snapshot transaction never fails with a serialization error, so there is nothing to retry.
 */
export const READ_SNAPSHOT_SQL = 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY';

export async function readInSnapshot<T>(
  database: Database,
  access: AccessContext,
  work: (tx: PoolClient, fresh: AccessContext) => Promise<T>,
): Promise<T> {
  return database.transaction(async tx => {
    // Before any other statement: the isolation level can only be set before the snapshot is taken.
    await tx.query(READ_SNAPSHOT_SQL);
    return work(tx, await snapshotAccess(tx, access));
  });
}

/** GET /api/metrics/agents: the same report as before (the mobile app reads it), read in the snapshot. */
export async function readAgentMetrics(
  access: AccessContext,
  period: MetricsQuery,
  now = new Date(),
  database: Database = db(),
): Promise<AgentMetricsReport> {
  return readInSnapshot(database, access, (tx, fresh) => getAgentMetrics(tx, requireAdmin(fresh), period, now));
}
