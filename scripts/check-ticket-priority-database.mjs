/**
 * F2 — the priority derived from the requester's category (migration 0024), against a real Postgres. Two workspaces,
 * A and B, everything fictitious; removed at the end by "ownerId".
 *
 * Only on the disposable CI database (DAYBOOK_DATABASE_CI=1): changing a category writes the append-only security
 * audit, like check-tenant-isolation-database.mjs.
 *
 * The creation runs the chain of app/api/tickets/route.ts through runOperation, with the same library functions,
 * locks and order (createLikeTheRoute, below), writes the F2 columns the route writes, answers with
 * presentTicketResult and stores storedTicketResult in operations. The route itself needs a signed session and
 * next/server's after(); its own 201 answer is covered by the e2e (desk.spec.ts «F2:», the portal, the owner and an
 * agent). The changes after the creation are the real ones: patchTicket, updateMember.
 *
 *   node --import tsx scripts/check-ticket-priority-database.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { getDatabase, getPool } from '../db/index.ts';
import { patchTicket, presentTicketResult, runOperation, storedTicketResult } from '../lib/ticket-mutations.ts';
import { ApiError, createTicketSchema } from '../lib/server.ts';
import { getSettingsInTransaction } from '../lib/settings-transaction.ts';
import { getEffectiveServicePolicy } from '../lib/service-policies.ts';
import { resolutionDeadline } from '../lib/ticket-sla.ts';
import { creationPriority } from '../lib/ticket-priority.ts';
import { lockRequesterSnapshot, lockTicketRequester } from '../lib/ticket-requester.ts';
import { updateMember } from '../lib/members.ts';
import { calculateTicketDueAt, readServicePolicySnapshot } from '../lib/sla-policy.ts';
import { databaseCheckCi } from './database-check-target.mjs';
import { seedQaWorkspaceProfiles } from './qa-workspace-profile.mjs';

const databaseCi = databaseCheckCi();
assert.ok(databaseCi, 'Esta prueba solo corre en la base desechable del CI (DAYBOOK_DATABASE_CI=1); nunca en QA.');
for (const name of ['RESEND_API_KEY', 'RESEND_INBOUND_API_KEY', 'DAYBOOK_EMAIL_FROM', 'VAPID_PRIVATE_KEY'])
  assert.ok(!process.env[name], `${name} debe estar vacío.`);

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 }),
  database = getDatabase();
const run = randomUUID(),
  now = new Date().toISOString();
/** The company policy of A's first company: hours no default has, so its deadline is unmistakable. */
const COMPANY_HOURS = { urgent: 2, high: 5, normal: 13, low: 40 };
/** F2 r2 (m-5): the policy of A's second company (A2), different in every hour from A1's and from the defaults. */
const SECOND_COMPANY_HOURS = { urgent: 3, high: 7, normal: 17, low: 50 };

function scope(label) {
  const ownerId = randomUUID(),
    organizationId = `qa-f2-${label}-${run}`,
    marker = `QA_F2_${label.toUpperCase()}_${run}`,
    companies = [randomUUID(), randomUUID()];
  const actor = (key, role, company = null) => {
    const id = randomUUID();
    return {
      key,
      organizationId,
      ownerId,
      userId: `qa-f2-user-${id}`,
      role,
      member: {
        id,
        role,
        name: `${marker} ${key}`,
        email: `${id}@example.test`,
        status: 'active',
        hasAccount: true,
        customerCompanyId: company,
        companyAccess: 'own',
        createdAt: now,
        updatedAt: now,
      },
    };
  };
  return {
    label,
    ownerId,
    organizationId,
    marker,
    companies,
    area: randomUUID(),
    actors: {
      owner: actor('owner', 'owner'),
      admin: actor('admin', 'admin'),
      agent: actor('agent', 'agent'),
      // Category Alta, job title and area, in the company with its own policy.
      high: actor('high', 'client', companies[0]),
      // Category Baja, in the same company.
      low: actor('low', 'client', companies[0]),
      // F2 r2 (m-5): category Alta too, in the second company, with a policy of its own.
      other: actor('other', 'client', companies[1]),
    },
  };
}
const A = scope('a'),
  B = scope('b');
const owners = [A.ownerId, B.ownerId];

async function seed(s) {
  await pool.query('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,$3,$4)', [
    s.organizationId,
    s.ownerId,
    `QA prioridad ${s.label}`,
    now,
  ]);
  await seedQaWorkspaceProfiles(pool, [s.ownerId]);
  await pool.query('INSERT INTO settings("ownerId",data) VALUES($1,$2)', [
    s.ownerId,
    JSON.stringify({ departments: ['Soporte'] }),
  ]);
  for (const [index, company] of s.companies.entries())
    await pool.query(
      'INSERT INTO "customerCompanies"(id,"organizationId","ownerId",name,"createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$5)',
      [company, s.organizationId, s.ownerId, `${s.marker} empresa ${index + 1}`, now],
    );
  await pool.query(
    'INSERT INTO "memberAreas"(id,"ownerId",name,archived,version,"createdAt","updatedAt") VALUES($1,$2,$3,false,0,$4,$4)',
    [s.area, s.ownerId, `${s.marker} área`, now],
  );
  for (const actor of Object.values(s.actors))
    await pool.query(
      'INSERT INTO members(id,"organizationId","ownerId","userId",email,name,role,status,"customerCompanyId","companyAccess","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,\'active\',$8,\'own\',$9,$9)',
      [
        actor.member.id,
        s.organizationId,
        s.ownerId,
        actor.userId,
        actor.member.email,
        actor.member.name,
        actor.role,
        actor.member.customerCompanyId,
        now,
      ],
    );
  await pool.query('UPDATE members SET "userTier"=\'high\',"jobTitle"=$1,"areaId"=$2 WHERE id=$3 AND "ownerId"=$4', [
    `${s.marker} cargo`,
    s.area,
    s.actors.high.member.id,
    s.ownerId,
  ]);
  await pool.query('UPDATE members SET "userTier"=\'low\' WHERE id=$1 AND "ownerId"=$2', [
    s.actors.low.member.id,
    s.ownerId,
  ]);
  await pool.query('UPDATE members SET "userTier"=\'high\' WHERE id=$1 AND "ownerId"=$2', [
    s.actors.other.member.id,
    s.ownerId,
  ]);
  // A policy of its own for each company (scopeKey = the company id), as an administrator would save them.
  for (const [company, hours] of [
    [s.companies[0], COMPANY_HOURS],
    [s.companies[1], SECOND_COMPANY_HOURS],
  ])
    await pool.query(
      'INSERT INTO "servicePolicies"(id,"ownerId","scopeKey","customerCompanyId","calendarJson","slaHoursJson",version,"createdAt","updatedAt") VALUES($1,$2,$3,$3,$4,$5,1,$6,$6)',
      [
        randomUUID(),
        s.ownerId,
        company,
        JSON.stringify({ mode: 'always', timeZone: 'America/Santiago', week: [], holidays: [] }),
        JSON.stringify(hours),
        now,
      ],
    );
}

/**
 * The creation of app/api/tickets/route.ts (POST), with its library functions, its locks, its order and its operation:
 * createTicketSchema → runOperation (ticket work lock → lockAccess → the operations row) → settings →
 * lockTicketRequester (the one read of the requester, F2 r2 m-7) → the policy of the requester's company →
 * creationPriority → resolutionDeadline → INSERT, answered by presentTicketResult and stored by storedTicketResult.
 * The calls are written as in the route (same names: access, data, fresh, requester, locked, snapshot), and
 * scripts/ticket-priority-lifecycle.test.ts compares them with the route's text. The route itself needs a signed
 * session and next/server's after(), so it cannot run here. Returns the inserted row, the answer and the operation.
 */
async function createLikeTheRoute(access, { requesterMemberId, priority, operationId = randomUUID() } = {}) {
  const data = createTicketSchema.parse({
    operationId,
    subject: 'QA prioridad',
    department: 'Soporte',
    body: 'QA prioridad',
    ...(requesterMemberId
      ? { requesterMemberId }
      : { requesterName: 'QA solicitante', requesterEmail: 'qa-solicitante@example.test' }),
    ...(priority ? { priority } : {}),
  });
  let inserted = null;
  const answer = await runOperation(
    access,
    data.operationId,
    'ticket',
    data,
    async (tx, fresh) => {
      const settings = await getSettingsInTransaction(tx, access.ownerId);
      const client = fresh.role === 'client';
      const locked = await lockTicketRequester(tx, access.ownerId, client ? fresh.member.id : data.requesterMemberId);
      let requester = {
        requesterMemberId: client ? fresh.member.id : null,
        requesterName: client ? fresh.member.name : data.requesterName || '',
        requesterEmail: client ? fresh.member.email : data.requesterEmail || '',
        customerCompanyId: client ? fresh.member.customerCompanyId : null,
      };
      if (!client && data.requesterMemberId) {
        const row = locked.member;
        if (!row || row.role !== 'client' || row.status === 'revoked')
          throw new ApiError(400, 'Selecciona una cuenta de cliente habilitada.');
        requester = {
          requesterMemberId: row.id,
          requesterName: row.name,
          requesterEmail: row.email,
          customerCompanyId: row.customerCompanyId,
        };
      }
      const policy = await getEffectiveServicePolicy(
        tx,
        access.ownerId,
        requester.customerCompanyId,
        settings.slaHours,
      );
      const snapshot = locked.snapshot;
      const { priority, prioritySource } = creationPriority(fresh.role, data.priority, snapshot.requesterTier);
      const now = new Date().toISOString();
      const dueAt = resolutionDeadline(now, priority, policy);
      const { rows } = await tx.query(
        `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId","customerCompanyId",department,status,priority,"createdAt","updatedAt","dueAt","slaPolicySnapshot","slaStartedAt","prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',$9,$10,$10,$11,$12,$10,$13,$14,$15,$16,$17) RETURNING *`,
        [
          access.ownerId,
          data.operationId,
          data.subject,
          requester.requesterName,
          requester.requesterEmail,
          requester.requesterMemberId,
          requester.customerCompanyId,
          data.department,
          priority,
          now,
          dueAt,
          JSON.stringify(policy),
          prioritySource,
          snapshot.requesterTier,
          snapshot.requesterJobTitle,
          snapshot.requesterAreaId,
          snapshot.requesterAreaName,
        ],
      );
      inserted = rows[0];
      return { ticket: rows[0] };
    },
    presentTicketResult,
    storedTicketResult,
  );
  return { ticket: inserted, answer, operationId: data.operationId };
}
/** The inserted row of a creation (createLikeTheRoute), for the checks that look at what was saved. */
const create = async (actor, options) => (await createLikeTheRoute(actor, options)).ticket;
const storedOperation = async (s, operationId) =>
  (
    await pool.query('SELECT "resultJson" FROM operations WHERE "operationId"=$1 AND "ownerId"=$2', [
      operationId,
      s.ownerId,
    ])
  ).rows[0]?.resultJson;
function hasKeyDeep(value, key) {
  const walk = node =>
    Array.isArray(node)
      ? node.some(walk)
      : node !== null &&
        typeof node === 'object' &&
        Object.entries(node).some(([name, item]) => name === key || walk(item));
  return walk(JSON.parse(JSON.stringify(value ?? null)));
}
const SNAPSHOT_KEYS = ['requesterTier', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'];

const row = async (s, id) =>
  (
    await pool.query(
      `SELECT id,priority,"prioritySource","requesterMemberId","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName","dueAt","slaStartedAt","slaPolicySnapshot",status,version
         FROM tickets WHERE id=$1 AND "ownerId"=$2`,
      [id, s.ownerId],
    )
  ).rows[0];
const priorityEvents = async (s, id) =>
  (
    await pool.query(
      `SELECT "actorMemberId","beforeValue","afterValue" FROM "ticketEvents" WHERE "ownerId"=$1 AND "ticketId"=$2 AND action='priority' ORDER BY "createdAt",id`,
      [s.ownerId, id],
    )
  ).rows;
const outcomes = async (s, id) =>
  (
    await pool.query(
      'SELECT "initialPriority","finalPriority" FROM "ticketSlaOutcomes" WHERE "ownerId"=$1 AND "ticketId"=$2 ORDER BY "resolvedAt",id',
      [s.ownerId, id],
    )
  ).rows;
/** Everything of the tickets and outcomes of a workspace that F2 could move. */
const ticketState = async s => ({
  tickets: (
    await pool.query(
      `SELECT id,priority,"prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName","dueAt",version,"updatedAt"
         FROM tickets WHERE "ownerId"=$1 ORDER BY id`,
      [s.ownerId],
    )
  ).rows,
  outcomes: (
    await pool.query(
      'SELECT id,"ticketId","initialPriority","finalPriority","dueAt" FROM "ticketSlaOutcomes" WHERE "ownerId"=$1 ORDER BY id',
      [s.ownerId],
    )
  ).rows,
});
const deniedWith = status => error => {
  assert.equal(error?.status, status, `Se esperaba ${status} y llegó ${error?.status}: ${error?.message}`);
  return true;
};
const deadline = (ticket, priority) =>
  calculateTicketDueAt(
    new Date(ticket.slaStartedAt).toISOString(),
    priority,
    readServicePolicySnapshot(ticket.slaPolicySnapshot),
  );
const passed = [];
async function check(name, work) {
  await work();
  passed.push(name);
}

try {
  await seed(A);
  await seed(B);
  const ticketB = await create(B.actors.high);

  // ---- Creation ----
  let fromPortal;
  await check('portal-high-with-company-policy', async () => {
    fromPortal = await create(A.actors.high);
    assert.deepEqual(
      {
        priority: fromPortal.priority,
        prioritySource: fromPortal.prioritySource,
        requesterTier: fromPortal.requesterTier,
        requesterJobTitle: fromPortal.requesterJobTitle,
        requesterAreaId: fromPortal.requesterAreaId,
        requesterAreaName: fromPortal.requesterAreaName,
      },
      {
        priority: 'high',
        prioritySource: 'tier',
        requesterTier: 'high',
        requesterJobTitle: `${A.marker} cargo`,
        requesterAreaId: A.area,
        requesterAreaName: `${A.marker} área`,
      },
    );
    // The policy frozen on the ticket is the company's, and the deadline is the one of «high» under it: 5 hours.
    const policy = readServicePolicySnapshot(fromPortal.slaPolicySnapshot);
    assert.deepEqual(policy.slaHours, COMPANY_HOURS);
    assert.equal(new Date(fromPortal.dueAt).toISOString(), deadline(fromPortal, 'high'));
    assert.equal(Date.parse(fromPortal.dueAt) - Date.parse(fromPortal.slaStartedAt), 5 * 3600000);
  });

  await check('company-a1-requester-does-not-change-a2-policy', async () => {
    // Spec L179 (F2 r2, m-5): the requester of A1 brings A1's rules; it never moves A2's, nor the policies themselves.
    const policies = async () =>
      (
        await pool.query(
          'SELECT id,"scopeKey","slaHoursJson",version,"updatedAt" FROM "servicePolicies" WHERE "ownerId"=$1 ORDER BY "scopeKey"',
          [A.ownerId],
        )
      ).rows;
    const before = await policies();
    assert.equal(before.length, 2, 'one policy per company of A');
    const hoursOf = ticket => readServicePolicySnapshot(ticket.slaPolicySnapshot).slaHours;
    const spanOf = ticket => Date.parse(ticket.dueAt) - Date.parse(ticket.slaStartedAt);
    // A1's user (Alta): A1's hours, 5 h for high; then A2's user (Alta too): A2's hours, 7 h, not A1's.
    const fromA1 = await create(A.actors.high);
    const fromA2 = await create(A.actors.other);
    assert.deepEqual([fromA1.customerCompanyId, fromA2.customerCompanyId], A.companies);
    assert.deepEqual(hoursOf(fromA1), COMPANY_HOURS);
    assert.deepEqual(hoursOf(fromA2), SECOND_COMPANY_HOURS);
    assert.deepEqual([spanOf(fromA1), spanOf(fromA2)], [5 * 3600000, 7 * 3600000]);
    // The team creating for each of them: the company comes from the requester's own row, never from the one before.
    const staffA2 = await create(A.actors.agent, { requesterMemberId: A.actors.other.member.id });
    const staffA1 = await create(A.actors.agent, { requesterMemberId: A.actors.high.member.id });
    assert.deepEqual([staffA2.customerCompanyId, staffA1.customerCompanyId], [A.companies[1], A.companies[0]]);
    assert.deepEqual([hoursOf(staffA2), hoursOf(staffA1)], [SECOND_COMPANY_HOURS, COMPANY_HOURS]);
    assert.deepEqual([spanOf(staffA2), spanOf(staffA1)], [7 * 3600000, 5 * 3600000]);
    // Lowering A1's ticket recomputes it with A1's frozen policy (13 h for normal); A2's ticket does not move.
    const a2Before = await row(A, fromA2.id);
    await patchTicket(A.actors.agent, fromA1.id, { priority: 'normal' });
    assert.equal(spanOf(await row(A, fromA1.id)), 13 * 3600000);
    assert.deepEqual(await row(A, fromA2.id), a2Before);
    // Nothing of the above wrote a policy.
    assert.deepEqual(await policies(), before);
  });

  await check('client-urgent-in-the-post-changes-nothing', async () => {
    const forged = await create(A.actors.high, { priority: 'urgent' });
    assert.deepEqual([forged.priority, forged.prioritySource], ['high', 'tier']);
    assert.equal(Date.parse(forged.dueAt) - Date.parse(forged.slaStartedAt), 5 * 3600000);
    const low = await create(A.actors.low, { priority: 'urgent' });
    assert.deepEqual([low.priority, low.prioritySource, low.requesterTier], ['low', 'tier', 'low']);
  });

  await check('staff-omits-or-chooses', async () => {
    const omitted = await create(A.actors.agent, {
      requesterMemberId: A.actors.high.member.id,
    });
    assert.deepEqual([omitted.priority, omitted.prioritySource], ['high', 'tier']);
    const chosen = await create(A.actors.agent, {
      requesterMemberId: A.actors.high.member.id,
      priority: 'low',
    });
    assert.deepEqual([chosen.priority, chosen.prioritySource, chosen.requesterTier], ['low', 'manual', 'high']);
    assert.equal(Date.parse(chosen.dueAt) - Date.parse(chosen.slaStartedAt), 40 * 3600000);
    // Without an account: normal by default, no snapshot, the default policy of the workspace (24 hours).
    const none = await create(A.actors.admin);
    assert.deepEqual(
      [none.priority, none.prioritySource, none.requesterTier, none.requesterJobTitle, none.requesterAreaName],
      ['normal', 'default', null, null, null],
    );
    assert.equal(Date.parse(none.dueAt) - Date.parse(none.slaStartedAt), 24 * 3600000);
  });

  await check('staff-creation-answer-and-stored-operation', async () => {
    // F2 r2 (I-4): an agent creates for the user with category Alta with «Según el solicitante» (no priority): high
    // by category; the answer carries the source and the job title, never the category, at any depth.
    const byAgent = await createLikeTheRoute(A.actors.agent, { requesterMemberId: A.actors.high.member.id });
    assert.deepEqual([byAgent.ticket.priority, byAgent.ticket.prioritySource], ['high', 'tier']);
    assert.equal(byAgent.ticket.requesterTier, 'high', 'saved with the category');
    assert.equal(hasKeyDeep(byAgent.answer, 'requesterTier'), false, 'the agent gets no category');
    assert.deepEqual(
      [byAgent.answer.ticket.priority, byAgent.answer.ticket.prioritySource, byAgent.answer.ticket.requesterJobTitle],
      ['high', 'tier', `${A.marker} cargo`],
    );
    for (const key of ['ownerId', 'creationKey', 'slaPolicySnapshot'])
      assert.equal(hasKeyDeep(byAgent.answer, key), false, key);
    // Owner and admin do get the category in their answer (the administration's).
    for (const key of ['owner', 'admin']) {
      const created = await createLikeTheRoute(A.actors[key], { requesterMemberId: A.actors.high.member.id });
      assert.deepEqual(
        [created.answer.ticket.priority, created.answer.ticket.prioritySource, created.answer.ticket.requesterTier],
        ['high', 'tier', 'high'],
        key,
      );
      // I-2: operations keeps none of the snapshot; the replay answers the same as the first time, from tickets.
      const stored = await storedOperation(A, created.operationId);
      for (const name of SNAPSHOT_KEYS) assert.equal(hasKeyDeep(JSON.parse(stored), name), false, `${key}: ${name}`);
      assert.ok(!stored.includes(`${A.marker} cargo`) && !stored.includes(A.area), `${key}: job title or area`);
      const replay = await createLikeTheRoute(A.actors[key], {
        requesterMemberId: A.actors.high.member.id,
        operationId: created.operationId,
      });
      assert.equal(replay.ticket, null, `${key}: no second insert`);
      assert.deepEqual(replay.answer, created.answer, `${key}: the replay answers the same`);
    }
    const agentStored = await storedOperation(A, byAgent.operationId);
    for (const name of SNAPSHOT_KEYS) assert.equal(hasKeyDeep(JSON.parse(agentStored), name), false, `agent: ${name}`);
    const agentReplay = await createLikeTheRoute(A.actors.agent, {
      requesterMemberId: A.actors.high.member.id,
      operationId: byAgent.operationId,
    });
    assert.deepEqual(agentReplay.answer, byAgent.answer);
    // The client's own creation (portal): none of the F2 columns in the answer, high by category, nothing in operations.
    const byClient = await createLikeTheRoute(A.actors.high);
    for (const name of ['prioritySource', ...SNAPSHOT_KEYS])
      assert.equal(hasKeyDeep(byClient.answer, name), false, `client: ${name}`);
    assert.equal(byClient.answer.ticket.priority, 'high');
    const clientStored = await storedOperation(A, byClient.operationId);
    for (const name of SNAPSHOT_KEYS)
      assert.equal(hasKeyDeep(JSON.parse(clientStored), name), false, `client: ${name}`);
  });

  await check('isolation-at-creation', async () => {
    // B's client named from A, as the route reads it (by A's "ownerId"): nobody, so 400, and nothing is written in A
    // (neither the ticket nor the operation).
    const before = (await pool.query('SELECT count(*)::int AS n FROM tickets WHERE "ownerId"=$1', [A.ownerId])).rows[0]
      .n;
    const operationId = randomUUID();
    await assert.rejects(
      createLikeTheRoute(A.actors.admin, { requesterMemberId: B.actors.high.member.id, operationId }),
      deniedWith(400),
    );
    assert.equal(
      (await pool.query('SELECT count(*)::int AS n FROM tickets WHERE "ownerId"=$1', [A.ownerId])).rows[0].n,
      before,
    );
    assert.equal(await storedOperation(A, operationId), undefined);
    // The read itself, by A's "ownerId": no account and no snapshot of B.
    await database.transaction(async tx =>
      assert.deepEqual(await lockTicketRequester(tx, A.ownerId, B.actors.high.member.id), {
        member: null,
        snapshot: { requesterTier: null, requesterJobTitle: null, requesterAreaId: null, requesterAreaName: null },
      }),
    );
    await database.transaction(async tx =>
      assert.deepEqual(await lockRequesterSnapshot(tx, A.ownerId, B.actors.high.member.id), {
        requesterTier: null,
        requesterJobTitle: null,
        requesterAreaId: null,
        requesterAreaName: null,
      }),
    );
  });

  // ---- Changes ----
  const untouchedB = await ticketState(B);

  await check('client-patch-is-403', async () => {
    const before = await row(A, fromPortal.id);
    await assert.rejects(patchTicket(A.actors.high, fromPortal.id, { priority: 'urgent' }), deniedWith(403));
    assert.deepEqual(await row(A, fromPortal.id), before);
    assert.deepEqual(await priorityEvents(A, fromPortal.id), []);
  });

  await check('agent-lowers-it', async () => {
    const before = await row(A, fromPortal.id);
    const { ticket } = await patchTicket(A.actors.agent, fromPortal.id, { priority: 'normal' });
    // The answer to an agent: the source and the snapshot of the team, never the category.
    assert.equal(ticket.prioritySource, 'manual');
    assert.equal(ticket.requesterJobTitle, `${A.marker} cargo`);
    assert.ok(!Object.hasOwn(ticket, 'requesterTier'));
    const after = await row(A, fromPortal.id);
    assert.deepEqual([after.priority, after.prioritySource], ['normal', 'manual']);
    // The deadline is recomputed from the frozen policy (13 hours for «normal»); the snapshot and the policy stay.
    assert.equal(new Date(after.dueAt).toISOString(), deadline(before, 'normal'));
    assert.equal(Date.parse(after.dueAt) - Date.parse(after.slaStartedAt), 13 * 3600000);
    for (const field of [
      'requesterTier',
      'requesterJobTitle',
      'requesterAreaId',
      'requesterAreaName',
      'slaPolicySnapshot',
      'slaStartedAt',
    ])
      assert.deepEqual(after[field], before[field], field);
    assert.deepEqual(await priorityEvents(A, fromPortal.id), [
      { actorMemberId: A.actors.agent.member.id, beforeValue: 'high', afterValue: 'normal' },
    ]);
    // The administration's answer carries the category.
    const { ticket: forAdmin } = await patchTicket(A.actors.admin, fromPortal.id, { subject: 'QA prioridad bajada' });
    assert.equal(forAdmin.requesterTier, 'high');
    assert.equal(forAdmin.prioritySource, 'manual');
  });

  await check('category-change-touches-no-ticket', async () => {
    const before = await ticketState(A);
    const { member } = await updateMember(A.actors.admin, A.actors.high.member.id, { userTier: 'low' });
    assert.equal(member.userTier, 'low');
    assert.deepEqual(await ticketState(A), before);
    await updateMember(A.actors.admin, A.actors.high.member.id, { userTier: 'high' });
    assert.deepEqual(await ticketState(A), before);
  });

  await check('resolve-after-lowering-keeps-high-normal', async () => {
    await patchTicket(A.actors.agent, fromPortal.id, { status: 'resolved' });
    assert.deepEqual(await outcomes(A, fromPortal.id), [{ initialPriority: 'high', finalPriority: 'normal' }]);
    // A ticket whose priority never changed: the same on both sides.
    const untouched = await create(A.actors.high);
    await patchTicket(A.actors.admin, untouched.id, { status: 'resolved' });
    assert.deepEqual(await outcomes(A, untouched.id), [{ initialPriority: 'high', finalPriority: 'high' }]);
    // Reopened, it keeps the priority in force (normal, manual) with the deadline of «normal».
    await patchTicket(A.actors.agent, fromPortal.id, { status: 'open' });
    const reopened = await row(A, fromPortal.id);
    assert.deepEqual([reopened.priority, reopened.prioritySource], ['normal', 'manual']);
    assert.equal(new Date(reopened.dueAt).toISOString(), deadline(reopened, 'normal'));
    // Solved again after raising it to urgent: the creation (high) and the last one (urgent).
    await patchTicket(A.actors.agent, fromPortal.id, { priority: 'urgent' });
    await patchTicket(A.actors.agent, fromPortal.id, { status: 'resolved' });
    assert.deepEqual((await outcomes(A, fromPortal.id)).at(-1), { initialPriority: 'high', finalPriority: 'urgent' });
  });

  await check('requester-change-rederives-only-tier', async () => {
    // By category: the new requester (Baja) brings low, by category, with a `priority` event of the actor.
    const byTier = await create(A.actors.agent, {
      requesterMemberId: A.actors.high.member.id,
    });
    await patchTicket(A.actors.agent, byTier.id, { requesterMemberId: A.actors.low.member.id });
    const rederived = await row(A, byTier.id);
    assert.deepEqual(
      [rederived.priority, rederived.prioritySource, rederived.requesterTier, rederived.requesterJobTitle],
      ['low', 'tier', 'low', null],
    );
    assert.equal(new Date(rederived.dueAt).toISOString(), deadline(rederived, 'low'));
    assert.deepEqual(await priorityEvents(A, byTier.id), [
      { actorMemberId: A.actors.agent.member.id, beforeValue: 'high', afterValue: 'low' },
    ]);
    // Manual: the snapshot follows the new requester; the priority and its source stay.
    const manual = await create(A.actors.agent, {
      requesterMemberId: A.actors.low.member.id,
      priority: 'urgent',
    });
    await patchTicket(A.actors.agent, manual.id, { requesterMemberId: A.actors.high.member.id });
    const kept = await row(A, manual.id);
    assert.deepEqual(
      [kept.priority, kept.prioritySource, kept.requesterTier, kept.requesterAreaName],
      ['urgent', 'manual', 'high', `${A.marker} área`],
    );
    assert.deepEqual(await priorityEvents(A, manual.id), []);
  });

  await check('isolation-between-a-and-b', async () => {
    // B's client as the requester of A's ticket: 400, and nothing moves.
    const target = await create(A.actors.high);
    const before = await row(A, target.id);
    await assert.rejects(
      patchTicket(A.actors.admin, target.id, { requesterMemberId: B.actors.high.member.id }),
      deniedWith(400),
    );
    assert.deepEqual(await row(A, target.id), before);
    // B's ticket through A's staff: 404, like an unknown id.
    for (const actor of [A.actors.admin, A.actors.agent])
      await assert.rejects(patchTicket(actor, ticketB.id, { priority: 'low' }), deniedWith(404));
    // B, from the first change of A on: the same tickets, priorities, sources, snapshots and outcomes.
    assert.deepEqual(await ticketState(B), untouchedB);
    assert.deepEqual(
      [ticketB.priority, ticketB.prioritySource, ticketB.requesterAreaName],
      ['high', 'tier', `${B.marker} área`],
    );
  });

  console.log(JSON.stringify({ result: 'PASS', workspaces: 2, checks: passed, externalRequests: 0 }));
} finally {
  for (const table of [
    // mailOutbox references ticketSatisfaction (the survey mail), so the mail goes first.
    'mailDeliveryEvents',
    'mailOutbox',
    'ticketSatisfaction',
    'ticketSlaOutcomes',
    'automationExecutions',
    'automationEvents',
    'pushDeliveries',
    'ticketEvents',
    'messages',
    'tickets',
    // The operations rows of createLikeTheRoute (runOperation), before the members they reference.
    'operations',
    'servicePolicies',
    'members',
    'memberAreas',
    'customerCompanies',
    'settings',
    'workspaceProfiles',
  ])
    await pool.query(`DELETE FROM "${table}" WHERE "ownerId"=ANY($1::text[])`, [owners]);
  // securityAudit is append-only (0012) and references organizations: a workspace with an audit row (the category
  // change) keeps its bare organization row, like the other database checks.
  await pool.query(
    `DELETE FROM organizations o WHERE o."ownerId"=ANY($1::text[])
       AND NOT EXISTS (SELECT 1 FROM "securityAudit" a WHERE a."ownerId"=o."ownerId")`,
    [owners],
  );
  for (const table of ['tickets', 'members', 'ticketSlaOutcomes', 'ticketEvents'])
    assert.equal(
      (await pool.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "ownerId"=ANY($1::text[])`, [owners])).rows[0]
        .n,
      0,
      `Limpieza incompleta en ${table}`,
    );
  await pool.end();
  await getPool().end();
}
