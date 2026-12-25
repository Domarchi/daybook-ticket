/**
 * «Eliminar y anonimizar» (lib/member-erasure.ts) against a real Postgres: everything fictitious, inside one
 * transaction that is always rolled back. Checks what is deleted, what is anonymized, what is kept, and that a person
 * with another workspace keeps their identity there.
 */
import { seedQaWorkspaceProfiles } from './qa-workspace-profile.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { ERASED_NAME, eraseMemberInTransaction, erasedEmail } from '../lib/member-erasure.ts';
import { databaseCheckCi } from './database-check-target.mjs';

const databaseCi = databaseCheckCi();
if (!databaseCi) {
  assert.equal(process.env.DAYBOOK_QA_ALLOW_TEST_DATABASE, '1');
  assert.equal(
    new URL(process.env.DATABASE_URL).hostname,
    'ep-falling-water-bbfa4ijl-pooler.c-15.us-east-1.aws.neon.tech',
  );
}
for (const name of ['RESEND_API_KEY', 'RESEND_INBOUND_API_KEY', 'VAPID_PRIVATE_KEY']) assert.ok(!process.env[name]);

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 }),
  client = await pool.connect();
const run = randomUUID(),
  now = new Date().toISOString();
const one = async (sql, values) => (await client.query(sql, values)).rows[0];

/** A workspace with its owner; returns the access context the library expects for that owner. */
async function workspace(label) {
  const ownerId = randomUUID(),
    org = `qa-erase-${label}-${run}`;
  await client.query('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,$3,$4)', [
    org,
    ownerId,
    `QA erase ${label}`,
    now,
  ]);
  await seedQaWorkspaceProfiles(client, [ownerId], now);
  const owner = await person({ org, ownerId }, 'owner', `owner-${label}`);
  return {
    org,
    ownerId,
    access: {
      organizationId: org,
      ownerId,
      userId: owner.userId,
      sessionId: owner.sessionId,
      role: 'owner',
      member: { id: owner.memberId, name: `QA owner ${label}`, email: owner.email, role: 'owner', status: 'active' },
    },
  };
}

/** A user with a session, a password and a membership; `userId` reuses an identity (another workspace). */
async function person(space, role, label, userId = null) {
  const memberId = randomUUID(),
    email = `qa-erase-${label}-${run}@example.test`,
    sessionId = randomUUID();
  const ownIdentity = !userId;
  userId ??= randomUUID();
  if (ownIdentity) {
    await client.query(
      'INSERT INTO "authUser"(id,name,email,"emailVerified","twoFactorEnabled","createdAt","updatedAt") VALUES($1,$2,$3,true,false,$4,$4)',
      [userId, `QA ${label}`, email, now],
    );
    await client.query(
      `INSERT INTO "authAccount"(id,"accountId","providerId","userId",password,"createdAt","updatedAt") VALUES($1,$2,'credential',$2,'QA-NOT-A-REAL-CREDENTIAL',$3,$3)`,
      [randomUUID(), userId, now],
    );
    await client.query(
      'INSERT INTO "authSession"(id,token,"userId","expiresAt","createdAt","updatedAt") VALUES($1,$2,$3,NOW()+interval \'1 day\',$4,$4)',
      [sessionId, `qa-erase-${randomUUID()}`, userId, now],
    );
    await client.query('INSERT INTO "userPreferences"("userId",theme,"updatedAt") VALUES($1,\'dark\',$2)', [
      userId,
      now,
    ]);
    await client.query(
      'INSERT INTO "authVerification"(id,identifier,value,"expiresAt","createdAt","updatedAt") VALUES($1,$2,$3,NOW()+interval \'1 hour\',$4,$4)',
      [randomUUID(), `reset-password:qa-${randomUUID()}`, userId, now],
    );
  }
  await client.query(
    `INSERT INTO members(id,"organizationId","ownerId","userId",name,email,role,status,"customerCompanyId","companyAccess","createdAt","updatedAt","isTest",phone)
     VALUES($1,$2,$3,$4,$5,$6,$7,'active',NULL,'own',$8,$8,$9,$10)`,
    [memberId, space.org, space.ownerId, userId, `QA ${label}`, email, role, now, role === 'client', '+56 9 1111 2222'],
  );
  return { memberId, userId, sessionId, email };
}

try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  const main = await workspace('main');
  const rosa = await person(main, 'client', 'rosa');

  // Her traces in the workspace: a ticket she asked for, her message, its history, a follower row, a push device,
  // a pending alert, the form she answered, an invitation still pending and equipment assigned to her.
  const ticketId = (
    await one(
      `INSERT INTO tickets("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId",department,status,priority,"createdAt","updatedAt","dueAt")
       VALUES($1,$2,'QA borrar','QA rosa',$3,$4,'Soporte','open','normal',$5,$5,$5) RETURNING id, version`,
      [main.ownerId, randomUUID(), rosa.email, rosa.memberId, now],
    )
  ).id;
  await client.query(
    `INSERT INTO messages("ownerId","ticketId",author,"authorMemberId","authorRole",body,kind,"createdAt") VALUES($1,$2,'QA rosa',$3,'client','Mi notebook no enciende','request',$4)`,
    [main.ownerId, ticketId, rosa.memberId, now],
  );
  await client.query(
    `INSERT INTO "ticketEvents"(id,"ownerId","ticketId","actorMemberId","actorName",action,"createdAt") VALUES($1,$2,$3,$4,'QA rosa','created',$5)`,
    [randomUUID(), main.ownerId, ticketId, rosa.memberId, now],
  );
  await client.query('INSERT INTO "ticketFollowers"("ownerId","ticketId","memberId","createdAt") VALUES($1,$2,$3,$4)', [
    main.ownerId,
    ticketId,
    rosa.memberId,
    now,
  ]);
  await client.query(
    `INSERT INTO "pushSubscriptions"(id,"ownerId","memberId",endpoint,p256dh,auth,active,"createdAt","updatedAt") VALUES($1,$2,$3,$4,'k','a',true,$5,$5)`,
    [randomUUID(), main.ownerId, rosa.memberId, `https://push.example.test/${run}`, now],
  );
  await client.query(
    `INSERT INTO "accessRequests"(id,"ownerId","organizationId",source,"externalId",name,email,phone,"jobTitle",status,"memberId",version,"createdAt","updatedAt")
     VALUES($1,$2,$3,'form',$4,'QA rosa',$5,'+56 9 1111 2222','Administrativa','invited',$6,0,$7,$7)`,
    [randomUUID(), main.ownerId, main.org, randomUUID(), rosa.email.toUpperCase(), rosa.memberId, now],
  );

  // F1 (0023): her category, job title and area, in an area of this workspace that stays in the catalog.
  const area = randomUUID();
  await client.query(
    'INSERT INTO "memberAreas"(id,"ownerId",name,archived,version,"createdAt","updatedAt") VALUES($1,$2,\'QA Finanzas\',false,0,$3,$3)',
    [area, main.ownerId, now],
  );
  await client.query(
    'UPDATE members SET "userTier"=\'high\',"jobTitle"=\'Jefa de finanzas\',"areaId"=$1 WHERE id=$2 AND "ownerId"=$3',
    [area, rosa.memberId, main.ownerId],
  );
  // F2 (0024): the ticket keeps a snapshot of her category, job title and area from when it was created.
  await client.query(
    `UPDATE tickets SET "prioritySource"='tier',priority='high',"requesterTier"='high',"requesterJobTitle"='Jefa de finanzas',
       "requesterAreaId"=$1,"requesterAreaName"='QA Finanzas' WHERE id=$2 AND "ownerId"=$3`,
    [area, ticketId, main.ownerId],
  );

  // F2 r2 (I-2): the creation of her ticket as operations kept it before this change — the full row (RETURNING *), with
  // her job title, area and category — and a second ticket of hers stored in the new format (no snapshot), plus one
  // still in progress ('null'). operationId is the ticket's creationKey, as in app/api/tickets/route.ts.
  const rosaTicket = await one('SELECT * FROM tickets WHERE id=$1', [ticketId]);
  const insertOperation = (operationId, memberId, resultJson) =>
    client.query(
      `INSERT INTO operations("operationId","ownerId","memberId",kind,"requestHash","resultJson","createdAt") VALUES($1,$2,$3,'ticket','qa-erase',$4,$5)`,
      [operationId, main.ownerId, memberId, resultJson, now],
    );
  await insertOperation(rosaTicket.creationKey, rosa.memberId, JSON.stringify({ ticket: rosaTicket }));
  assert.match(
    (await one('SELECT "resultJson" FROM operations WHERE "operationId"=$1', [rosaTicket.creationKey])).resultJson,
    /Jefa de finanzas/,
    'positive control: the old row carries her job title',
  );
  const newFormat = await one(
    `INSERT INTO tickets("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId",department,status,priority,"createdAt","updatedAt","dueAt","prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName")
     VALUES($1,$2,'QA borrar 2','QA rosa',$3,$4,'Soporte','open','high',$5,$5,$5,'tier','high','Jefa de finanzas',$6,'QA Finanzas') RETURNING id,"creationKey"`,
    [main.ownerId, randomUUID(), rosa.email, rosa.memberId, now, area],
  );
  const newFormatJson = JSON.stringify({
    ticket: { id: newFormat.id, subject: 'QA borrar 2', prioritySource: 'tier' },
  });
  await insertOperation(newFormat.creationKey, main.access.member.id, newFormatJson);
  const inProgress = await one(
    `INSERT INTO tickets("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId",department,status,priority,"createdAt","updatedAt","dueAt")
     VALUES($1,$2,'QA borrar 3','QA rosa',$3,$4,'Soporte','open','normal',$5,$5,$5) RETURNING id,"creationKey"`,
    [main.ownerId, randomUUID(), rosa.email, rosa.memberId, now],
  );
  await insertOperation(inProgress.creationKey, rosa.memberId, 'null');

  // Somebody else's data must not move.
  const pedro = await person(main, 'client', 'pedro');
  await client.query(
    'UPDATE members SET "userTier"=\'low\',"jobTitle"=\'Analista\',"areaId"=$1 WHERE id=$2 AND "ownerId"=$3',
    [area, pedro.memberId, main.ownerId],
  );
  // Pedro's ticket, its snapshot and its stored creation (old format) stay as they are.
  const pedroTicket = await one(
    `INSERT INTO tickets("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId",department,status,priority,"createdAt","updatedAt","dueAt","prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName")
     VALUES($1,$2,'QA pedro','QA pedro',$3,$4,'Soporte','open','low',$5,$5,$5,'tier','low','Analista',$6,'QA Finanzas') RETURNING *`,
    [main.ownerId, randomUUID(), pedro.email, pedro.memberId, now, area],
  );
  const pedroJson = JSON.stringify({ ticket: pedroTicket });
  await insertOperation(pedroTicket.creationKey, pedro.memberId, pedroJson);

  // F2 r4 (I-2b): survey answers as operations kept them before F2 r4 — the full ticket row (SELECT * of lockTicket) —
  // for her and for Pedro, plus one of hers in the new format and one still in progress. Only the requester answers.
  const insertSurvey = (memberId, resultJson) => {
    const operationId = randomUUID();
    return client
      .query(
        `INSERT INTO operations("operationId","ownerId","memberId",kind,"requestHash","resultJson","createdAt") VALUES($1,$2,$3,'satisfaction','qa-erase',$4,$5)`,
        [operationId, main.ownerId, memberId, resultJson, now],
      )
      .then(() => operationId);
  };
  const survey = ticket => ({
    id: randomUUID(),
    ticketId: ticket,
    resolvedAt: now,
    score: 5,
    comment: 'Muy buena atención',
    submittedAt: now,
    available: false,
  });
  const rosaSurvey = survey(ticketId),
    rosaOldSurvey = await insertSurvey(rosa.memberId, JSON.stringify({ ticket: rosaTicket, satisfaction: rosaSurvey }));
  assert.match(
    (await one('SELECT "resultJson" FROM operations WHERE "operationId"=$1', [rosaOldSurvey])).resultJson,
    /Jefa de finanzas/,
    'positive control: the old survey row carries her job title',
  );
  const rosaNewSurveyJson = JSON.stringify({ ticket: { id: newFormat.id }, satisfaction: survey(newFormat.id) }),
    rosaNewSurvey = await insertSurvey(rosa.memberId, rosaNewSurveyJson),
    rosaSurveyInProgress = await insertSurvey(rosa.memberId, 'null');
  const pedroSurveyJson = JSON.stringify({ ticket: pedroTicket, satisfaction: survey(pedroTicket.id) }),
    pedroSurvey = await insertSurvey(pedro.memberId, pedroSurveyJson);

  // Limits: the owner and oneself cannot be erased; the confirmation is the route's job.
  await assert.rejects(eraseMemberInTransaction(client, main.access, main.access.member.id), /propietaria/);

  // The erasure runs over a recording client, so its cleanups of operations can be explained below (m-3).
  const recorded = [];
  const recording = { query: (sql, values) => (recorded.push({ sql, values }), client.query(sql, values)) };
  const result = await eraseMemberInTransaction(recording, main.access, rosa.memberId, now);
  assert.equal(result.identityDeleted, true);
  assert.equal(result.tickets, 3, 'her three tickets');
  assert.equal(result.messages, 1);

  const member = await one('SELECT * FROM members WHERE id=$1', [rosa.memberId]);
  assert.deepEqual(
    { name: member.name, email: member.email, phone: member.phone, userId: member.userId, status: member.status },
    { name: ERASED_NAME, email: erasedEmail(rosa.memberId), phone: null, userId: null, status: 'revoked' },
  );
  // F1: job title and area cleared, category back to the default; the area itself and Pedro's attributes stay.
  assert.deepEqual(
    { userTier: member.userTier, jobTitle: member.jobTitle, areaId: member.areaId },
    { userTier: 'normal', jobTitle: null, areaId: null },
  );
  assert.equal((await one('SELECT count(*)::int AS n FROM "memberAreas" WHERE id=$1', [area])).n, 1);
  assert.deepEqual(await one('SELECT "userTier","jobTitle","areaId" FROM members WHERE id=$1', [pedro.memberId]), {
    userTier: 'low',
    jobTitle: 'Analista',
    areaId: area,
  });
  const ticket = await one('SELECT * FROM tickets WHERE id=$1', [ticketId]);
  assert.equal(ticket.requesterName, ERASED_NAME);
  assert.equal(ticket.requesterEmail, erasedEmail(rosa.memberId));
  assert.equal(ticket.subject, 'QA borrar', 'the ticket itself is kept');
  // F2 r2 (I-2, spec §3 L72): the whole snapshot is anonymized — job title, area and category — in every ticket of
  // hers; the priority and its source do not move.
  const snapshotOf = row => ({
    requesterJobTitle: row.requesterJobTitle,
    requesterTier: row.requesterTier,
    requesterAreaId: row.requesterAreaId,
    requesterAreaName: row.requesterAreaName,
    priority: row.priority,
    prioritySource: row.prioritySource,
  });
  assert.deepEqual(snapshotOf(ticket), {
    requesterJobTitle: null,
    requesterTier: null,
    requesterAreaId: null,
    requesterAreaName: null,
    priority: 'high',
    prioritySource: 'tier',
  });
  assert.deepEqual(snapshotOf(await one('SELECT * FROM tickets WHERE id=$1', [newFormat.id])), {
    requesterJobTitle: null,
    requesterTier: null,
    requesterAreaId: null,
    requesterAreaName: null,
    priority: 'high',
    prioritySource: 'tier',
  });
  // Neither tickets nor operations keep her job title or her category anywhere.
  const SNAPSHOT_KEYS = ['requesterJobTitle', 'requesterTier', 'requesterAreaId', 'requesterAreaName'];
  const hers = await client.query(
    `SELECT t.id,t."requesterJobTitle",t."requesterTier",o."resultJson" FROM tickets t
       LEFT JOIN operations o ON o."operationId"=t."creationKey" AND o."ownerId"=t."ownerId"
      WHERE t."ownerId"=$1 AND t."requesterMemberId"=$2 ORDER BY t.id`,
    [main.ownerId, rosa.memberId],
  );
  assert.equal(hers.rows.length, 3);
  for (const row of hers.rows) {
    assert.equal(row.requesterJobTitle, null, `ticket ${row.id}: job title`);
    assert.equal(row.requesterTier, null, `ticket ${row.id}: category`);
    assert.ok(row.resultJson !== null, `ticket ${row.id}: its creation is stored`);
    assert.ok(!row.resultJson.includes('Jefa de finanzas'), `ticket ${row.id}: operations keeps her job title`);
    for (const key of SNAPSHOT_KEYS)
      assert.ok(!row.resultJson.includes(key), `ticket ${row.id}: operations keeps ${key}`);
  }
  // The old-format row keeps the rest (the replay reads the snapshot from tickets); the new one is not rewritten, and
  // the one in progress stays 'null'.
  const oldStored = JSON.parse(
    (await one('SELECT "resultJson" FROM operations WHERE "operationId"=$1', [rosaTicket.creationKey])).resultJson,
  );
  assert.deepEqual(
    [oldStored.ticket.id, oldStored.ticket.priority, oldStored.ticket.prioritySource],
    [ticketId, 'high', 'tier'],
  );
  assert.equal(
    (await one('SELECT "resultJson" FROM operations WHERE "operationId"=$1', [newFormat.creationKey])).resultJson,
    newFormatJson,
  );
  assert.equal(
    (await one('SELECT "resultJson" FROM operations WHERE "operationId"=$1', [inProgress.creationKey])).resultJson,
    'null',
  );
  // Pedro's ticket and its stored creation do not move.
  assert.deepEqual(snapshotOf(await one('SELECT * FROM tickets WHERE id=$1', [pedroTicket.id])), {
    requesterJobTitle: 'Analista',
    requesterTier: 'low',
    requesterAreaId: area,
    requesterAreaName: 'QA Finanzas',
    priority: 'low',
    prioritySource: 'tier',
  });
  assert.equal(
    (await one('SELECT "resultJson" FROM operations WHERE "operationId"=$1', [pedroTicket.creationKey])).resultJson,
    pedroJson,
  );

  // F2 r4 (I-2b): her old survey row is reduced to { ticket: { id }, satisfaction } — what the new ones keep — so it no
  // longer has her job title, area, category, name nor email; the replay still finds the ticket id.
  const storedOf = async operationId =>
    (await one('SELECT "resultJson" FROM operations WHERE "operationId"=$1', [operationId])).resultJson;
  const oldSurvey = await storedOf(rosaOldSurvey);
  assert.deepEqual(JSON.parse(oldSurvey), { ticket: { id: ticketId }, satisfaction: rosaSurvey });
  for (const text of ['Jefa de finanzas', 'QA Finanzas', area, rosa.email, 'QA rosa', ...SNAPSHOT_KEYS])
    assert.ok(!oldSurvey.includes(text), `her old survey row keeps ${text}`);
  // The new-format row is not rewritten (byte for byte), the one in progress stays 'null', and Pedro's does not move.
  assert.equal(await storedOf(rosaNewSurvey), rosaNewSurveyJson);
  assert.equal(await storedOf(rosaSurveyInProgress), 'null');
  assert.equal(await storedOf(pedroSurvey), pedroSurveyJson);
  // None of her operations, of any kind, keeps her job title or a snapshot key.
  const herOperations = await client.query(
    `SELECT "operationId",kind,"resultJson" FROM operations WHERE "ownerId"=$1 AND "memberId"=$2`,
    [main.ownerId, rosa.memberId],
  );
  assert.ok(herOperations.rows.length >= 4, 'her creations and surveys');
  for (const row of herOperations.rows)
    for (const text of ['Jefa de finanzas', ...SNAPSHOT_KEYS])
      assert.ok(!row.resultJson.includes(text), `${row.kind} ${row.operationId} keeps ${text}`);

  // m-3: the two cleanups of operations use indexes with a condition — never a sequential scan nor a full index scan of
  // operations or tickets. Sequential scans are disabled only for the EXPLAIN: on these tiny tables the planner would
  // prefer one even with a usable index; disabled, a Seq Scan in the plan means there is no index it can use.
  const cleanups = recorded.filter(call => /^UPDATE operations\b/.test(call.sql));
  assert.equal(cleanups.length, 2, 'the creations and the surveys');
  const nodesOf = (node, found = []) => {
    found.push(node);
    for (const child of node.Plans ?? []) nodesOf(child, found);
    return found;
  };
  await client.query('SET LOCAL enable_seqscan = off');
  try {
    for (const [label, { sql, values }] of [
      ['creations', cleanups[0]],
      ['surveys', cleanups[1]],
    ]) {
      const raw = (await client.query(`EXPLAIN (FORMAT JSON) ${sql}`, values)).rows[0]['QUERY PLAN'];
      const nodes = nodesOf((typeof raw === 'string' ? JSON.parse(raw) : raw)[0].Plan);
      const reads = nodes.filter(
        node => node['Node Type'] !== 'ModifyTable' && ['operations', 'tickets'].includes(node['Relation Name']),
      );
      assert.ok(
        reads.some(node => node['Relation Name'] === 'operations'),
        `${label}: positive control, the plan reads operations`,
      );
      for (const node of reads) {
        const where = `${label}: ${node['Node Type']} on ${node['Relation Name']}`;
        if (node['Node Type'] === 'Bitmap Heap Scan') {
          const bitmaps = nodesOf(node).filter(child => child['Node Type'] === 'Bitmap Index Scan');
          assert.ok(bitmaps.length && bitmaps.every(child => child['Index Cond']), where);
        } else {
          assert.ok(['Index Scan', 'Index Only Scan'].includes(node['Node Type']), where);
          assert.ok(node['Index Cond'], `${where} without an index condition (it would read the whole index)`);
        }
      }
      if (label === 'surveys')
        assert.ok(
          nodes.some(node => node['Index Name'] === 'operations_scope'),
          'surveys: found by operations_scope (ownerId, memberId, kind)',
        );
    }
  } finally {
    await client.query('RESET enable_seqscan');
  }
  const message = await one('SELECT * FROM messages WHERE "ticketId"=$1', [ticketId]);
  assert.equal(message.author, ERASED_NAME);
  assert.equal(message.body, 'Mi notebook no enciende', 'what she wrote stays as the company record');
  assert.equal(
    (await one('SELECT "actorName" FROM "ticketEvents" WHERE "ticketId"=$1', [ticketId])).actorName,
    ERASED_NAME,
  );
  const request = await one('SELECT * FROM "accessRequests" WHERE "memberId"=$1', [rosa.memberId]);
  assert.deepEqual(
    { name: request.name, email: request.email, phone: request.phone, jobTitle: request.jobTitle },
    { name: ERASED_NAME, email: null, phone: null, jobTitle: null },
  );
  for (const table of ['ticketFollowers', 'pushSubscriptions'])
    assert.equal(
      (await one(`SELECT count(*)::int AS n FROM "${table}" WHERE "memberId"=$1`, [rosa.memberId])).n,
      0,
      table,
    );
  // Her identity is gone everywhere: user, sessions, password, preferences and reset links.
  assert.equal((await one('SELECT count(*)::int AS n FROM "authUser" WHERE id=$1', [rosa.userId])).n, 0);
  for (const table of ['authSession', 'authAccount', 'userPreferences'])
    assert.equal((await one(`SELECT count(*)::int AS n FROM "${table}" WHERE "userId"=$1`, [rosa.userId])).n, 0, table);
  assert.equal((await one('SELECT count(*)::int AS n FROM "authVerification" WHERE value=$1', [rosa.userId])).n, 0);
  // The action is in the security audit; Pedro is untouched.
  assert.ok(
    await one('SELECT 1 FROM "securityAudit" WHERE "ownerId"=$1 AND "targetId"=$2', [main.ownerId, rosa.memberId]),
  );
  const untouched = await one('SELECT name, email, "userId" FROM members WHERE id=$1', [pedro.memberId]);
  assert.deepEqual(untouched, { name: 'QA pedro', email: pedro.email, userId: pedro.userId });

  // Erasing twice is refused.
  await assert.rejects(eraseMemberInTransaction(client, main.access, rosa.memberId), /ya fue eliminada/);

  // A person who also belongs to another workspace keeps their identity there; only this membership is erased.
  const other = await workspace('other');
  const ana = await person(main, 'agent', 'ana');
  await person(other, 'agent', 'ana-other', ana.userId);
  const second = await eraseMemberInTransaction(client, main.access, ana.memberId, now);
  assert.equal(second.identityDeleted, false);
  assert.equal((await one('SELECT count(*)::int AS n FROM "authUser" WHERE id=$1', [ana.userId])).n, 1);
  assert.equal((await one('SELECT count(*)::int AS n FROM "authSession" WHERE "userId"=$1', [ana.userId])).n, 1);
  assert.equal((await one('SELECT "userId" FROM members WHERE id=$1', [ana.memberId])).userId, null);

  console.log('member erasure: anonymizes, deletes the identity only when it is not used elsewhere, keeps tickets');
} finally {
  await client.query('ROLLBACK');
  client.release();
  await pool.end();
}
