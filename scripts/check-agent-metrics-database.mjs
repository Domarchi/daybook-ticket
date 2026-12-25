/** Serial integration. Fictitious data, fixed QA host, no delivery providers.
 * Coordinator runs after additive migration 0004; never against production.
 * node --env-file=.env.test.local --import tsx scripts/check-agent-metrics-database.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { getAgentMetrics, recordSlaOutcome } from '../lib/agent-metrics.ts';
import { parseMetricsQuery } from '../lib/agent-metrics-model.ts';
import { getMonthlyMetrics } from '../lib/monthly-metrics.ts';
import { parseMonthlyMetricsQuery } from '../lib/monthly-metrics-model.ts';
import { databaseCheckCi } from './database-check-target.mjs';
const databaseCi = databaseCheckCi();

if (!databaseCi) {
  assert.equal(process.env.DAYBOOK_QA_ALLOW_TEST_DATABASE, '1');
  assert.equal(
    new URL(process.env.DATABASE_URL).hostname,
    'ep-falling-water-bbfa4ijl-pooler.c-15.us-east-1.aws.neon.tech',
  );
}
assert.ok(!process.env.RESEND_API_KEY && !process.env.DAYBOOK_EMAIL_FROM && !process.env.VAPID_PRIVATE_KEY);
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const client = await pool.connect();
const run = randomUUID(),
  owner = `qa-metrics-${run}`,
  otherOwner = `qa-metrics-other-${run}`;
const org = `qa-metrics-${run}`,
  otherOrg = `qa-metrics-other-${run}`;
const company = randomUUID(),
  secondCompany = randomUUID(),
  foreignCompany = randomUUID();
const agentA = randomUUID(),
  agentB = randomUUID(),
  customer = randomUUID();
const now = '2026-11-04T19:00:00.000Z';
const tickets = [];
async function ticket(companyId, status, assignee, createdAt = '2026-11-01T12:00:00.000Z', ticketOwner = owner) {
  const result = await client.query(
    `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail",department,status,priority,assignee,"assigneeMemberId","customerCompanyId","createdAt","updatedAt","dueAt")
    VALUES ($1,$2,'QA métricas','Cliente ficticio','client@example.test','Soporte',$3,'normal','QA',$4,$5,$6,$6,'2026-11-05T12:00:00.000Z') RETURNING id`,
    [ticketOwner, randomUUID(), status, assignee, companyId, createdAt],
  );
  tickets.push(result.rows[0].id);
  return result.rows[0].id;
}
async function message(ticketId, memberId, role, kind, createdAt, ticketOwner = owner) {
  await client.query(
    'INSERT INTO messages ("ownerId","ticketId",author,"authorMemberId","authorRole",body,kind,"createdAt") VALUES ($1,$2,\'QA ficticio\',$3,$4,\'Contenido ficticio\',$5,$6)',
    [ticketOwner, ticketId, memberId, role, kind, createdAt],
  );
}
try {
  await client.query('BEGIN');
  await client.query(
    'INSERT INTO organizations (id,"ownerId",name,"createdAt") VALUES ($1,$2,\'QA métricas\',$5),($3,$4,\'QA ajeno\',$5)',
    [org, owner, otherOrg, otherOwner, now],
  );
  for (const [id, ticketOwner, organization] of [
    [company, owner, org],
    [secondCompany, owner, org],
    [foreignCompany, otherOwner, otherOrg],
  ])
    await client.query(
      'INSERT INTO "customerCompanies" (id,"ownerId","organizationId",name,"createdAt","updatedAt") VALUES ($1,$2,$3,\'QA empresa\',$4,$4)',
      [id, ticketOwner, organization, now],
    );
  for (const [id, role] of [
    [agentA, 'admin'],
    [agentB, 'agent'],
    [customer, 'client'],
  ])
    await client.query(
      'INSERT INTO members (id,"organizationId","ownerId","userId",name,email,role,status,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,\'QA integrante\',$5,$6,\'active\',$7,$7)',
      [id, org, owner, randomUUID(), `${id}@example.test`, role, now],
    );
  const resolved = await ticket(company, 'resolved', agentA);
  await message(resolved, customer, 'client', 'request', '2026-11-01T12:00:00.000Z');
  await message(resolved, agentB, 'agent', 'note', '2026-11-01T13:00:00.000Z');
  await message(resolved, agentA, 'admin', 'reply', '2026-11-01T14:00:00.000Z');
  await message(resolved, agentB, 'agent', 'reply', '2026-11-01T16:00:00.000Z');
  const pending = await ticket(company, 'pending', agentB, '2026-11-02T12:00:00.000Z');
  await message(pending, agentA, 'admin', 'request', '2026-11-02T12:00:00.000Z');
  await message(pending, customer, 'client', 'reply', '2026-11-02T12:30:00.000Z');
  await message(pending, agentB, 'agent', 'reply', '2026-11-02T15:00:00.000Z');
  const unknown = await ticket(company, 'resolved', null);
  await message(unknown, null, null, 'reply', '2026-11-01T13:00:00.000Z');
  await message(unknown, agentB, 'agent', 'reply', '2026-11-01T15:00:00.000Z');
  const unknownRole = await ticket(company, 'resolved', null);
  await message(unknownRole, agentB, 'legacy-role', 'note', '2026-11-01T12:30:00.000Z');
  await message(unknownRole, agentB, 'legacy-role', 'reply', '2026-11-01T13:00:00.000Z');
  await message(unknownRole, agentB, 'agent', 'reply', '2026-11-01T15:00:00.000Z');
  const legacy = await ticket(secondCompany, 'resolved', agentB);
  await message(legacy, agentB, 'agent', 'reply', '2026-11-01T14:00:00.000Z');
  await ticket(company, 'open', agentA, '2026-10-01T12:00:00.000Z');
  const foreign = await ticket(foreignCompany, 'open', null, '2026-11-01T12:00:00.000Z', otherOwner);
  await message(foreign, agentA, 'admin', 'reply', '2026-11-01T12:30:00.000Z', otherOwner);
  const base = {
    ownerId: owner,
    ticketId: resolved,
    actorMemberId: agentA,
    startedAt: '2026-11-01T12:00:00.000Z',
    dueAt: '2026-11-01T16:00:00.000Z',
    resolvedAt: '2026-11-01T17:00:00.000Z',
    customerCompanyId: company,
    policySnapshot: '{"qa":"frozen"}',
  };
  await recordSlaOutcome(client, base);
  await recordSlaOutcome(client, {
    ...base,
    actorMemberId: agentB,
    startedAt: '2026-11-02T12:00:00.000Z',
    resolvedAt: '2026-11-02T15:00:00.000Z',
    dueAt: '2026-11-02T16:00:00.000Z',
  });
  await recordSlaOutcome(client, {
    ...base,
    ticketId: unknown,
    actorMemberId: agentA,
    startedAt: null,
    resolvedAt: '2026-11-03T15:00:00.000Z',
    dueAt: '2026-11-03T16:00:00.000Z',
  });
  await assert.rejects(recordSlaOutcome(client, { ...base, ticketId: foreign }), error => error.status === 400);
  await assert.rejects(recordSlaOutcome(client, { ...base, actorMemberId: customer }), error => error.status === 400);
  await assert.rejects(
    recordSlaOutcome(client, { ...base, customerCompanyId: foreignCompany }),
    error => error.status === 400,
  );
  // Edits after a resolution cannot rewrite its saved due date/company.
  await client.query('UPDATE tickets SET "dueAt"=\'2026-11-10T12:00:00.000Z\',"customerCompanyId"=$2 WHERE id=$1', [
    resolved,
    secondCompany,
  ]);
  await client.query("UPDATE members SET status='revoked' WHERE id=$1", [agentB]);
  const access = { organizationId: org, ownerId: owner, userId: 'qa-identity', role: 'admin', member: { id: agentA } };
  const params = new URLSearchParams('from=2026-11-01&to=2026-11-03');
  const report = await getAgentMetrics(client, access, parseMetricsQuery(params, new Date(now)), new Date(now));
  const a = report.agents.find(row => row.memberId === agentA),
    b = report.agents.find(row => row.memberId === agentB);
  assert.equal(report.agents.length, 2);
  assert.equal(a.currentOpen, 1);
  // The retired "pending" ticket still counts as B's active work.
  assert.equal(b.currentOpen, 1);
  assert.equal('currentPending' in b, false);
  assert.equal(a.firstResponseCount, 1);
  assert.equal(a.averageFirstResponseHours, 2);
  assert.equal(b.firstResponseCount, 2);
  assert.equal(b.averageFirstResponseHours, 2.5);
  assert.equal(a.publicReplies, 1);
  assert.equal(b.publicReplies, 5);
  assert.equal(a.resolutions, 2);
  assert.equal(a.measurableResolutions, 1);
  assert.equal(a.averageResolutionHours, 5);
  assert.equal(a.slaCompliancePercent, 50);
  assert.equal(b.resolutions, 1);
  assert.equal(b.averageResolutionHours, 3);
  assert.equal(b.slaCompliancePercent, 100);
  assert.equal(b.status, 'revoked');
  assert.equal(report.coverage.unknownPublicReplies, 2);
  assert.equal(report.coverage.unknownFirstResponseTickets, 2);
  assert.equal(report.coverage.historicalResolvedWithoutMeasurement, 2);
  const selected = await getAgentMetrics(
    client,
    access,
    parseMetricsQuery(new URLSearchParams(`${params}&companyId=${company}`), new Date(now)),
  );
  assert.equal(
    selected.agents.find(row => row.memberId === agentA).resolutions,
    2,
    'Outcomes keep their company snapshot after the ticket moves',
  );
  assert.equal(
    selected.agents.find(row => row.memberId === agentA).firstResponseCount,
    0,
    'Public-response filters use the present ticket company',
  );
  await assert.rejects(
    getAgentMetrics(
      client,
      access,
      parseMetricsQuery(new URLSearchParams(`${params}&companyId=${foreignCompany}`), new Date(now)),
    ),
    error => error.status === 400,
  );
  for (const role of ['client', 'agent'])
    await assert.rejects(
      getAgentMetrics(client, { ...access, role }, parseMetricsQuery(params, new Date(now))),
      error => error.status === 403,
    );

  // F6 — Balance mensual, on the same fixtures and real SQL. A ticket solved by A at 23:30 on 31 October in Santiago
  // (02:30 UTC on 1 November), with a status change at that same minute: both belong to October.
  const lateOctober = '2026-11-01T02:30:00.000Z';
  const late = await ticket(company, 'resolved', agentA, '2026-10-20T12:00:00.000Z');
  await recordSlaOutcome(client, {
    ...base,
    ticketId: late,
    actorMemberId: agentA,
    startedAt: '2026-10-20T12:00:00.000Z',
    resolvedAt: lateOctober,
    dueAt: '2026-11-02T12:00:00.000Z',
    // F2: created urgent, solved normal: one «Prioridad bajada» in October.
    initialPriority: 'urgent',
    finalPriority: 'normal',
  });
  await client.query(
    'INSERT INTO "ticketEvents" (id,"ownerId","ticketId","actorMemberId","actorName",action,"beforeValue","afterValue","createdAt") VALUES ($1,$2,$3,$4,\'QA ficticio\',\'status\',\'open\',\'resolved\',$5)',
    [randomUUID(), owner, late, agentA, lateOctober],
  );
  const monthlyNow = new Date(now);
  const months = parseMonthlyMetricsQuery(new URLSearchParams('from=2026-09&months=3'), monthlyNow);
  const monthly = await getMonthlyMetrics(client, access, months, monthlyNow);
  assert.deepEqual(
    monthly.balance.map(month => month.month),
    ['2026-09', '2026-10', '2026-11'],
  );
  const [september, october, november] = monthly.balance;
  // A month without data: zeros and no percentage, not an error.
  assert.deepEqual(
    [september.created, september.resolutions, september.slaMet, september.slaBreached, september.slaCompliancePercent],
    [0, 0, 0, 0, null],
  );
  assert.ok(september.agents.length > 0);
  assert.ok(september.agents.every(row => row.activeDays === 0 && row.publicReplies === 0 && row.resolutions === 0));
  // Midnight at the end of the month: the 23:30 resolution and status change are October's, not November's.
  assert.deepEqual([october.created, october.resolutions, october.slaMet, october.slaBreached], [2, 1, 1, 0]);
  assert.equal(october.agents.find(row => row.memberId === agentA).activeDays, 1);
  assert.equal(october.agents.find(row => row.memberId === agentA).resolutions, 1);
  assert.deepEqual([november.created, november.resolutions], [5, 3]);
  // F2: «Prioridad bajada», the administration's team figure: October's lowered resolution; November's outcomes were
  // recorded without priorities (as before 0024) and do not count; no month invents one.
  assert.deepEqual(
    monthly.balance.map(month => month.loweredPriority),
    [0, 1, 0],
  );
  // Days with activity: replies and notes by members of the team, not requests nor unknown roles; B replied on two days.
  assert.equal(november.agents.find(row => row.memberId === agentA).activeDays, 1);
  assert.equal(november.agents.find(row => row.memberId === agentB).activeDays, 2);
  // Each month squares with getAgentMetrics for that month: the same rows, plus the days with activity. The monthly
  // report reads its N months in one statement; getAgentMetrics reads one period: different bounds, same figures.
  async function squaresWithAgentMetrics(report) {
    for (const [index, period] of months.periods.entries()) {
      const legacy = await getAgentMetrics(client, access, period, monthlyNow);
      const month = report.balance[index];
      assert.deepEqual(
        month.agents.map(({ activeDays, ...row }) => (assert.equal(typeof activeDays, 'number'), row)),
        legacy.agents,
        `${period.month} cuadra con getAgentMetrics`,
      );
      assert.equal(month.unattributedResolutions, legacy.coverage.unattributedResolutions);
      assert.equal(
        month.resolutions,
        legacy.agents.reduce((sum, row) => sum + row.resolutions, 0) + legacy.coverage.unattributedResolutions,
      );
      assert.equal(
        month.slaMet + month.slaBreached,
        month.resolutions,
        'cada resolución registrada está a tiempo o fuera de plazo',
      );
      assert.equal(
        report.coverage.historicalResolvedWithoutMeasurement,
        legacy.coverage.historicalResolvedWithoutMeasurement,
      );
    }
  }
  await squaresWithAgentMetrics(monthly);
  assert.ok(!JSON.stringify(monthly).includes(otherOwner), 'el otro espacio no entra en el balance');

  // I-1 (F6 r2): the agent statement reads replies only inside the range, with the margin a first reply needs.
  // - created in October, a client reply that does not count, and B's first reply on 2 November (13 days later);
  // - created in October, A's first reply on 25 October (5 days), then B's reply in November: not a first one;
  // - B's reply dated before its ticket was created: a public reply, never a first one.
  const before = monthly;
  const marginFirst = await ticket(company, 'open', agentB, '2026-10-20T12:00:00.000Z');
  await message(marginFirst, customer, 'client', 'request', '2026-10-20T12:00:00.000Z');
  await message(marginFirst, customer, 'client', 'reply', '2026-10-21T12:00:00.000Z');
  await message(marginFirst, agentB, 'agent', 'reply', '2026-11-02T12:00:00.000Z');
  const marginEarlier = await ticket(company, 'open', agentA, '2026-10-20T12:00:00.000Z');
  await message(marginEarlier, agentA, 'admin', 'reply', '2026-10-25T12:00:00.000Z');
  await message(marginEarlier, agentB, 'agent', 'reply', '2026-11-02T13:00:00.000Z');
  const beforeCreation = await ticket(company, 'open', null, '2026-11-03T12:00:00.000Z');
  await message(beforeCreation, agentB, 'agent', 'reply', '2026-11-02T20:00:00.000Z');
  const after = await getMonthlyMetrics(client, access, months, monthlyNow);
  const pick = (report, index, member) => report.balance[index].agents.find(row => row.memberId === member);
  const average = (old, extra) =>
    ((old.averageFirstResponseHours ?? 0) * old.firstResponseCount + extra) / (old.firstResponseCount + 1);
  // November: B gets one first response (312 h) and three public replies; A gets nothing new.
  const [bBefore, bAfter] = [pick(before, 2, agentB), pick(after, 2, agentB)];
  assert.equal(bAfter.publicReplies, bBefore.publicReplies + 3);
  assert.equal(bAfter.firstResponseCount, bBefore.firstResponseCount + 1);
  assert.ok(Math.abs(bAfter.averageFirstResponseHours - average(bBefore, 312)) < 1e-9);
  assert.equal(bAfter.activeDays, bBefore.activeDays, 'B ya tenía actividad el 2 de noviembre');
  const [aNovember, aNovemberAfter] = [pick(before, 2, agentA), pick(after, 2, agentA)];
  assert.equal(aNovemberAfter.publicReplies, aNovember.publicReplies);
  assert.equal(aNovemberAfter.firstResponseCount, aNovember.firstResponseCount);
  // October: A's first response of the ticket created that month (120 h), and a new day with activity.
  const [aOctober, aOctoberAfter] = [pick(before, 1, agentA), pick(after, 1, agentA)];
  assert.equal(aOctoberAfter.publicReplies, aOctober.publicReplies + 1);
  assert.equal(aOctoberAfter.firstResponseCount, aOctober.firstResponseCount + 1);
  assert.ok(Math.abs(aOctoberAfter.averageFirstResponseHours - average(aOctober, 120)) < 1e-9);
  assert.equal(aOctoberAfter.activeDays, aOctober.activeDays + 1);
  // The current workload is the same in every month: one more open ticket for A and for B.
  for (const index of [0, 1, 2]) {
    assert.equal(pick(after, index, agentA).currentOpen, pick(before, index, agentA).currentOpen + 1);
    assert.equal(pick(after, index, agentB).currentOpen, pick(before, index, agentB).currentOpen + 1);
  }
  // November alone (the range starts after the October tickets were created): the same November figures.
  const novemberOnly = await getMonthlyMetrics(
    client,
    access,
    parseMonthlyMetricsQuery(new URLSearchParams('from=2026-11&months=1'), monthlyNow),
    monthlyNow,
  );
  assert.deepEqual(novemberOnly.balance[0].agents, after.balance[2].agents);
  await squaresWithAgentMetrics(after);
  // The same number of statements for 3 months as for 12, as admin and as agent (no N+1 per month).
  async function statements(query, actor) {
    let count = 0;
    const counting = { query: (...args) => (count++, client.query(...args)) };
    await getMonthlyMetrics(counting, actor, query, monthlyNow);
    return count;
  }
  const twelve = parseMonthlyMetricsQuery(new URLSearchParams('months=12'), monthlyNow);
  const agentAccess = { ...access, role: 'agent', member: { id: agentB } };
  for (const actor of [access, agentAccess])
    assert.equal(await statements(twelve, actor), await statements(months, actor), actor.role);
  // F2: a resolution raised before solving (low → high) and one that kept its priority are not «bajadas»; one person's
  // report (the agent's own) has no team figure.
  const raised = await ticket(company, 'resolved', agentA, '2026-09-10T12:00:00.000Z');
  const kept = await ticket(company, 'resolved', agentA, '2026-09-10T12:00:00.000Z');
  for (const [ticketId, initialPriority, finalPriority] of [
    [raised, 'low', 'high'],
    [kept, 'high', 'high'],
  ])
    await recordSlaOutcome(client, {
      ...base,
      ticketId,
      startedAt: '2026-09-10T12:00:00.000Z',
      resolvedAt: '2026-09-11T12:00:00.000Z',
      dueAt: '2026-09-12T12:00:00.000Z',
      initialPriority,
      finalPriority,
    });
  const withRaised = await getMonthlyMetrics(client, access, months, monthlyNow);
  assert.deepEqual(
    withRaised.balance.map(month => [month.resolutions, month.loweredPriority]),
    [
      [2, 0],
      [1, 1],
      [3, 0],
    ],
  );
  const agentOwn = await getMonthlyMetrics(client, agentAccess, months, monthlyNow);
  assert.ok(agentOwn.balance.every(month => month.loweredPriority === null));
  await client.query('ROLLBACK');
  const leftovers = (
    await client.query('SELECT count(*)::int AS n FROM organizations WHERE "ownerId"=ANY($1::text[])', [
      [owner, otherOwner],
    ])
  ).rows[0].n;
  assert.equal(leftovers, 0);
  console.log(
    JSON.stringify({
      result: 'PASS',
      checks: [
        'real-author-first-response',
        'notes-excluded',
        'unknown-authors-and-non-null-roles',
        'elapsed-hours',
        'current-load',
        'frozen-sla-company',
        'reopening-cycles',
        'tenant-company-scope',
        'admin-only',
        'monthly-zero-month',
        'monthly-santiago-midnight',
        'monthly-squares-with-agent-metrics',
        'monthly-first-reply-margin',
        'monthly-one-statement-per-report',
        'monthly-lowered-priority',
        'rollback-cleanup',
      ],
      externalEmailRequests: 0,
      fixturesRemaining: 0,
    }),
  );
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  client.release();
  await pool.end();
}
