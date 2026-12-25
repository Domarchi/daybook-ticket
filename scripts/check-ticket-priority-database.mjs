/**
 * F2 — the priority derived from the requester's category (migration 0024), against a real Postgres. Two workspaces,
 * A and B, everything fictitious; removed at the end by "ownerId".
 *
 * Only on the disposable CI database (DAYBOOK_DATABASE_CI=1): changing a category writes the append-only security
 * audit, like check-tenant-isolation-database.mjs.
 *
 * The creation runs the chain of app/api/tickets/route.ts with the same library functions, locks and order (ticket work
 * lock → lockAccess → settings → service policy of the company → lockRequesterSnapshot → creationPriority →
 * resolutionDeadline) and writes the columns the route writes. The route itself needs a signed session and the HTTP
 * harness of F0b (see scripts/tenant-isolation-manifest.ts); its own answer is covered by the e2e (desk.spec.ts «F2:»).
 * The changes after the creation are the real ones: patchTicket, updateMember.
 *
 *   node --import tsx scripts/check-ticket-priority-database.mjs
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { getDatabase, getPool } from '../db/index.ts';
import { lockAccess, patchTicket } from '../lib/ticket-mutations.ts';
import { acquireTicketWorkLock } from '../lib/work-lock.ts';
import { getSettingsInTransaction } from '../lib/settings-transaction.ts';
import { getEffectiveServicePolicy } from '../lib/service-policies.ts';
import { resolutionDeadline } from '../lib/ticket-sla.ts';
import { creationPriority } from '../lib/ticket-priority.ts';
import { lockRequesterSnapshot } from '../lib/ticket-requester.ts';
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
  // A policy of its own for the first company (scopeKey = the company id), as an administrator would save it.
  await pool.query(
    'INSERT INTO "servicePolicies"(id,"ownerId","scopeKey","customerCompanyId","calendarJson","slaHoursJson",version,"createdAt","updatedAt") VALUES($1,$2,$3,$3,$4,$5,1,$6,$6)',
    [
      randomUUID(),
      s.ownerId,
      s.companies[0],
      JSON.stringify({ mode: 'always', timeZone: 'America/Santiago', week: [], holidays: [] }),
      JSON.stringify(COMPANY_HOURS),
      now,
    ],
  );
}

/** The creation chain of app/api/tickets/route.ts, in its order, with its library functions and locks. */
async function createLikeTheRoute(actor, { requesterMemberId = null, priority, companyId = null } = {}) {
  return database.transaction(async tx => {
    await acquireTicketWorkLock(tx, actor.ownerId);
    const fresh = await lockAccess(tx, actor);
    const settings = await getSettingsInTransaction(tx, actor.ownerId);
    const client = fresh.role === 'client';
    const requester = client ? fresh.member.id : requesterMemberId;
    const company = client ? fresh.member.customerCompanyId : companyId;
    const policy = await getEffectiveServicePolicy(tx, actor.ownerId, company, settings.slaHours);
    const snapshot = await lockRequesterSnapshot(tx, actor.ownerId, requester);
    const derived = creationPriority(fresh.role, priority, snapshot.requesterTier);
    const at = new Date().toISOString();
    const { rows } = await tx.query(
      `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId","customerCompanyId",department,status,priority,"createdAt","updatedAt","dueAt","slaPolicySnapshot","slaStartedAt","prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName")
       VALUES ($1,$2,'QA prioridad','QA solicitante','qa-solicitante@example.test',$3,$4,'Soporte','open',$5,$6,$6,$7,$8,$6,$9,$10,$11,$12,$13) RETURNING *`,
      [
        actor.ownerId,
        randomUUID(),
        requester,
        company,
        derived.priority,
        at,
        resolutionDeadline(at, derived.priority, policy),
        JSON.stringify(policy),
        derived.prioritySource,
        snapshot.requesterTier,
        snapshot.requesterJobTitle,
        snapshot.requesterAreaId,
        snapshot.requesterAreaName,
      ],
    );
    return rows[0];
  });
}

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
  const ticketB = await createLikeTheRoute(B.actors.high);

  // ---- Creation ----
  let fromPortal;
  await check('portal-high-with-company-policy', async () => {
    fromPortal = await createLikeTheRoute(A.actors.high);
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

  await check('client-urgent-in-the-post-changes-nothing', async () => {
    const forged = await createLikeTheRoute(A.actors.high, { priority: 'urgent' });
    assert.deepEqual([forged.priority, forged.prioritySource], ['high', 'tier']);
    assert.equal(Date.parse(forged.dueAt) - Date.parse(forged.slaStartedAt), 5 * 3600000);
    const low = await createLikeTheRoute(A.actors.low, { priority: 'urgent' });
    assert.deepEqual([low.priority, low.prioritySource, low.requesterTier], ['low', 'tier', 'low']);
  });

  await check('staff-omits-or-chooses', async () => {
    const omitted = await createLikeTheRoute(A.actors.agent, {
      requesterMemberId: A.actors.high.member.id,
      companyId: A.companies[0],
    });
    assert.deepEqual([omitted.priority, omitted.prioritySource], ['high', 'tier']);
    const chosen = await createLikeTheRoute(A.actors.agent, {
      requesterMemberId: A.actors.high.member.id,
      companyId: A.companies[0],
      priority: 'low',
    });
    assert.deepEqual([chosen.priority, chosen.prioritySource, chosen.requesterTier], ['low', 'manual', 'high']);
    assert.equal(Date.parse(chosen.dueAt) - Date.parse(chosen.slaStartedAt), 40 * 3600000);
    // Without an account: normal by default, no snapshot, the default policy of the workspace (24 hours).
    const none = await createLikeTheRoute(A.actors.admin);
    assert.deepEqual(
      [none.priority, none.prioritySource, none.requesterTier, none.requesterJobTitle, none.requesterAreaName],
      ['normal', 'default', null, null, null],
    );
    assert.equal(Date.parse(none.dueAt) - Date.parse(none.slaStartedAt), 24 * 3600000);
  });

  await check('isolation-at-creation', async () => {
    // B's client named from A: read by A's "ownerId", it is nobody (normal, default, no snapshot of B).
    const foreign = await createLikeTheRoute(A.actors.admin, { requesterMemberId: B.actors.high.member.id });
    assert.deepEqual(
      [foreign.priority, foreign.prioritySource, foreign.requesterTier, foreign.requesterJobTitle],
      ['normal', 'default', null, null],
    );
    assert.ok(!JSON.stringify(foreign).includes(B.marker));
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
    const untouched = await createLikeTheRoute(A.actors.high);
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
    const byTier = await createLikeTheRoute(A.actors.agent, {
      requesterMemberId: A.actors.high.member.id,
      companyId: A.companies[0],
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
    const manual = await createLikeTheRoute(A.actors.agent, {
      requesterMemberId: A.actors.low.member.id,
      companyId: A.companies[0],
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
    const target = await createLikeTheRoute(A.actors.high);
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
