/**
 * Centro de control, invitar (E4: lib/control-invite.ts) against a real Postgres. Only fictitious @example.test people
 * in two workspaces created here (the second one only proves that nothing crosses). At the end everything is deleted
 * except the workspaces and their audit rows (the audit trail cannot be changed or deleted, by design).
 * Nothing reaches a mail provider: the outbox rows are only queued.
 */
import { seedQaWorkspaceProfiles } from './qa-workspace-profile.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { databaseCheckCi } from './database-check-target.mjs';

const databaseCi = databaseCheckCi();
if (!databaseCi) {
  console.log('Solo corre en la base desechable del CI (DAYBOOK_DATABASE_CI=1).');
  process.exit(0);
}
for (const name of ['RESEND_API_KEY', 'RESEND_INBOUND_API_KEY', 'VAPID_PRIVATE_KEY']) assert.ok(!process.env[name]);
process.env.DAYBOOK_SITE_URL ||= 'http://127.0.0.1:5176';

const { inviteFromControl, listControlCompanies } = await import('../lib/control-invite.ts');
const { controlMemberAccess } = await import('../lib/control-access.ts');
const { setControlJob } = await import('../lib/control-jobs.ts');
const { enqueueInvitationReminders, listInvitationAccounts } = await import('../lib/invitation-reminders.ts');
const { withinSendingHours } = await import('../lib/invitation-reminders-model.ts');
const { consumeRateLimit, RATE_RULES, rateLimitKey } = await import('../lib/rate-limit.ts');
const { getDatabase, getPool } = await import('../db/index.ts');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const run = randomUUID().slice(0, 8);
const mine = { ownerId: randomUUID(), org: `qa-invite-${run}`, name: 'QA invitar' };
const other = { ownerId: randomUUID(), org: `qa-invite-otro-${run}`, name: 'QA otro espacio' };
const iso = new Date().toISOString();
const past = new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString();
const users = [];
const q = (sql, values) => pool.query(sql, values);
const database = getDatabase();

async function company(space, label) {
  const id = randomUUID();
  await q(
    'INSERT INTO "customerCompanies"(id,"organizationId","ownerId",name,"createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$5)',
    [id, space.org, space.ownerId, `QA ${label} ${run}`, iso],
  );
  return { id, name: `QA ${label} ${run}` };
}

async function member(space, label, role, status, { withUser = false, companyId = null, email = null } = {}) {
  const id = randomUUID();
  const address = email ?? `qa-invite-${label}-${run}@example.test`;
  let userId = null;
  if (withUser) {
    userId = randomUUID();
    users.push(userId);
    await q(
      'INSERT INTO "authUser"(id,name,email,"emailVerified","twoFactorEnabled","createdAt","updatedAt") VALUES($1,$2,$3,true,false,$4,$4)',
      [userId, `QA ${label}`, address, iso],
    );
  }
  await q(
    `INSERT INTO members(id,"organizationId","ownerId","userId",name,email,role,status,"customerCompanyId","companyAccess","createdAt","updatedAt")
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'own',$10,$10)`,
    [id, space.org, space.ownerId, userId, `QA ${label}`, address, role, status, companyId, iso],
  );
  return { id, email: address };
}

async function invitation(space, memberId, expiresAt) {
  await q('INSERT INTO invitations("memberId","ownerId","tokenHash","expiresAt","createdAt") VALUES($1,$2,$3,$4,$5)', [
    memberId,
    space.ownerId,
    randomUUID().replaceAll('-', '').padEnd(64, '0'),
    expiresAt,
    past,
  ]);
}

async function mail(space, memberId, { bounced = false } = {}) {
  await q(
    `INSERT INTO "mailOutbox"(id,"ownerId","eventKey",event,"recipientMemberId",status,attempts,"createdAt","updatedAt","bouncedAt")
     VALUES($1,$2,$3,'invitation',$4,'sent',1,$5,$5,$6)`,
    [randomUUID(), space.ownerId, `qa-invite:${randomUUID()}`, memberId, past, bounced ? past : null],
  );
}

const counts = async space =>
  Object.fromEntries(
    await Promise.all(
      [
        ['members', 'SELECT count(*)::int AS n FROM members WHERE "ownerId"=$1'],
        ['invitations', 'SELECT count(*)::int AS n FROM invitations WHERE "ownerId"=$1'],
        ['mail', 'SELECT count(*)::int AS n FROM "mailOutbox" WHERE "ownerId"=$1'],
        ['audit', 'SELECT count(*)::int AS n FROM "securityAudit" WHERE "ownerId"=$1'],
      ].map(async ([key, sql]) => [key, (await q(sql, [space.ownerId])).rows[0].n]),
    ),
  );

try {
  for (const space of [mine, other]) {
    await q('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,$3,$4)', [
      space.org,
      space.ownerId,
      space.name,
      iso,
    ]);
    await seedQaWorkspaceProfiles(pool, [space.ownerId], iso);
  }
  const c1 = await company(mine, 'Empresa uno');
  const c2 = await company(mine, 'Empresa dos');
  const foreignCompany = await company(other, 'Empresa ajena');
  await member(mine, 'owner', 'owner', 'active', { withUser: true });
  const admin = await member(mine, 'admin', 'admin', 'active', { withUser: true });
  const agent = await member(mine, 'agente', 'agent', 'active', { withUser: true });
  const active = await member(mine, 'activa', 'client', 'active', { withUser: true, companyId: c1.id });
  const invited = await member(mine, 'invitada', 'client', 'invited', { companyId: c1.id });
  const expired = await member(mine, 'vencida', 'client', 'invited', { companyId: c1.id });
  const bounced = await member(mine, 'rebotada', 'client', 'invited', { companyId: c1.id });
  const revoked = await member(mine, 'revocada', 'client', 'revoked', { companyId: c1.id });
  const inTwo = await member(mine, 'en-dos', 'client', 'active', { withUser: true, companyId: c2.id });
  const inTwoInvited = await member(mine, 'en-dos-invitada', 'client', 'invited', { companyId: c2.id });
  await invitation(mine, invited.id, new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString());
  await invitation(mine, expired.id, past);
  await invitation(mine, bounced.id, new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString());
  await invitation(mine, inTwoInvited.id, new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString());
  for (const m of [invited, expired, inTwoInvited]) await mail(mine, m.id);
  await mail(mine, bounced.id, { bounced: true });
  // Someone with an address only the other workspace knows.
  const onlyThere = await member(other, 'solo-ajena', 'client', 'active', {
    withUser: true,
    companyId: foreignCompany.id,
  });

  const access = await controlMemberAccess(admin.id);
  assert.equal(access.ownerId, mine.ownerId);
  const call = (input, dryRun = false) =>
    inviteFromControl(database, access, {
      requestId: randomUUID(),
      email: `nueva-${randomUUID().slice(0, 6)}-${run}@example.test`,
      name: 'Ana Nueva',
      companyId: c1.id,
      dryRun,
      ...input,
    });

  // Companies: only this workspace's, active, ordered; nothing of the other one.
  const companies = await listControlCompanies(database, access);
  assert.deepEqual(companies.map(item => item.id).sort(), [c1.id, c2.id].sort());
  assert.ok(companies.every(item => item.active === true && typeof item.name === 'string'));
  assert.ok(!JSON.stringify(companies).includes(foreignCompany.id));

  // dryRun: says what would happen and writes nothing (not even an audit row).
  let before = await counts(mine);
  const dry = await call({ email: `  Ana.Dry-${run}@EXAMPLE.test ` }, true);
  assert.deepEqual(dry.response, { ok: true, outcome: 'would_invite', dryRun: true });
  assert.equal(dry.queued, false);
  assert.deepEqual(await counts(mine), before);
  assert.equal(
    (await q('SELECT count(*)::int AS n FROM members WHERE lower(email) LIKE $1', [`ana.dry-${run}%`])).rows[0].n,
    0,
  );

  // The real invitation: the same member, invitation row and email the team panel creates.
  const requestId = randomUUID();
  const email = `  Ana.Nueva-${run}@EXAMPLE.test `;
  before = await counts(mine);
  const first = await call({ requestId, email });
  assert.equal(first.response.outcome, 'invited');
  assert.equal(first.response.dryRun, false);
  assert.equal(first.response.state, 'invited');
  assert.ok(first.response.accountId);
  const hours = (Date.parse(first.response.expiresAt) - Date.now()) / 3600000;
  assert.ok(hours > 71 && hours <= 72, `El vencimiento es el de siempre (72 h): ${hours}`);
  assert.equal(first.queued, true);
  const row = (await q('SELECT * FROM members WHERE id=$1', [first.response.accountId])).rows[0];
  assert.equal(row.email, `ana.nueva-${run}@example.test`);
  assert.deepEqual(
    [
      row.role,
      row.status,
      row.userId,
      row.customerCompanyId,
      row.companyAccess,
      row.isTest,
      row.ownerId,
      row.organizationId,
      row.invitedBy,
    ],
    ['client', 'invited', null, c1.id, 'own', false, mine.ownerId, mine.org, admin.id],
  );
  assert.equal(row.name, 'Ana Nueva');
  const link = (
    await q('SELECT "expiresAt","acceptedAt" FROM invitations WHERE "memberId"=$1 AND "ownerId"=$2', [
      row.id,
      mine.ownerId,
    ])
  ).rows;
  assert.equal(link.length, 1);
  assert.equal(link[0].acceptedAt, null);
  assert.equal(link[0].expiresAt, first.response.expiresAt);
  const mails = (
    await q(
      'SELECT event,status,"actionUrl","recipientMemberId" FROM "mailOutbox" WHERE "ownerId"=$1 AND "recipientMemberId"=$2',
      [mine.ownerId, row.id],
    )
  ).rows;
  assert.equal(mails.length, 1);
  assert.equal(mails[0].event, 'invitation');
  assert.ok(['queued', 'awaiting_configuration'].includes(mails[0].status));
  assert.match(mails[0].actionUrl, /\/login\?invite=[a-f0-9]{64}$/);
  const audit = (
    await q(
      `SELECT action,"targetId","actorName","actorMemberId" FROM "securityAudit" WHERE "ownerId"=$1 AND "targetId" LIKE $2`,
      [mine.ownerId, `control:invitation_created:%`],
    )
  ).rows;
  assert.deepEqual(
    audit.map(a => a.targetId),
    [`control:invitation_created:center:owner:${requestId}:${row.id}|${first.response.expiresAt}`],
  );
  assert.equal(audit[0].action, 'configuration_changed');
  assert.equal(audit[0].actorMemberId, admin.id);
  assert.match(audit[0].actorName, /Centro de control/);
  const after = await counts(mine);
  assert.deepEqual(after, {
    members: before.members + 1,
    invitations: before.invitations + 1,
    mail: before.mail + 1,
    audit: before.audit + 1,
  });

  // The same requestId again: the same answer and no second member, link, email or audit row.
  const replay = await call({ requestId, email });
  assert.deepEqual(replay.response, first.response);
  assert.equal(replay.queued, false);
  assert.deepEqual(await counts(mine), after);
  // …also when the replay arrives in parallel with the original.
  const twinId = randomUUID();
  const twinMail = `gemela-${run}@example.test`;
  const [x, y] = await Promise.all([
    call({ requestId: twinId, email: twinMail }),
    call({ requestId: twinId, email: twinMail }),
  ]);
  assert.deepEqual(x.response, y.response);
  assert.equal(x.response.outcome, 'invited');
  assert.equal([x, y].filter(item => item.queued).length, 1);
  assert.equal(
    (await q('SELECT count(*)::int AS n FROM members WHERE email=$1 AND "ownerId"=$2', [twinMail, mine.ownerId]))
      .rows[0].n,
    1,
  );
  // The same requestId with other data is refused, without echoing either.
  await assert.rejects(call({ requestId, email: `otra-${run}@example.test` }), error => {
    assert.equal(error.status, 409);
    assert.ok(!error.message.includes('example.test') && !error.message.includes('Ana'));
    return true;
  });
  await assert.rejects(call({ requestId, email, companyId: c2.id }), error => error.status === 409);
  assert.deepEqual(await counts(mine), {
    ...after,
    members: after.members + 1,
    invitations: after.invitations + 1,
    mail: after.mail + 1,
    audit: after.audit + 1,
  });

  // dryRun does not consume the requestId: the real call with it still invites.
  const reused = randomUUID();
  const reusedMail = `ensayo-${run}@example.test`;
  assert.equal((await call({ requestId: reused, email: reusedMail }, true)).response.outcome, 'would_invite');
  assert.equal((await call({ requestId: reused, email: reusedMail }, true)).response.outcome, 'would_invite');
  assert.equal((await call({ requestId: reused, email: reusedMail })).response.outcome, 'invited');
  // …and a dryRun after the real one reports the person as already invited, without writing.
  const beforeDry = await counts(mine);
  const dryAfter = await call({ requestId: reused, email: reusedMail }, true);
  assert.equal(dryAfter.response.outcome, 'already_invited');
  assert.equal(dryAfter.response.dryRun, true);
  assert.deepEqual(await counts(mine), beforeDry);

  // Already there: nothing new is sent, whatever the case of the address.
  const stable = await counts(mine);
  const outcomeOf = async (person, extra = {}) =>
    (await call({ email: person.email.toUpperCase(), ...extra })).response;
  const activeAnswer = await outcomeOf(active);
  assert.deepEqual(
    {
      outcome: activeAnswer.outcome,
      state: activeAnswer.state,
      accountId: activeAnswer.accountId,
      dryRun: activeAnswer.dryRun,
    },
    { outcome: 'already_active', state: 'active', accountId: active.id, dryRun: false },
  );
  const invitedAnswer = await outcomeOf(invited);
  assert.deepEqual(
    [invitedAnswer.outcome, invitedAnswer.state, invitedAnswer.accountId],
    ['already_invited', 'invited', invited.id],
  );
  assert.ok(Date.parse(invitedAnswer.expiresAt) > Date.now());
  const expiredAnswer = await outcomeOf(expired);
  assert.deepEqual([expiredAnswer.outcome, expiredAnswer.state], ['already_invited', 'expired']);
  const bouncedAnswer = await outcomeOf(bounced);
  assert.deepEqual(
    [bouncedAnswer.outcome, bouncedAnswer.state, bouncedAnswer.accountId],
    ['bounced', 'bounced', bounced.id],
  );
  const revokedAnswer = await outcomeOf(revoked);
  assert.deepEqual([revokedAnswer.outcome, revokedAnswer.state], ['already_invited', 'revoked']);
  assert.equal((await outcomeOf(agent)).outcome, 'already_active');
  assert.deepEqual(await counts(mine), stable, 'Ningún resultado «ya existe» escribió ni envió algo.');
  assert.equal((await q('SELECT status FROM members WHERE id=$1', [bounced.id])).rows[0].status, 'invited');
  assert.equal((await q('SELECT status FROM members WHERE id=$1', [revoked.id])).rows[0].status, 'revoked');

  // Someone who already belongs to ANOTHER company of this workspace stays there, and which one is not said.
  for (const person of [inTwo, inTwoInvited]) {
    const answer = await outcomeOf(person);
    assert.deepEqual(answer, { ok: true, outcome: 'other_company', dryRun: false });
    const dryAnswer = await outcomeOf(person, { dryRun: true });
    assert.deepEqual(dryAnswer, { ok: true, outcome: 'other_company', dryRun: true });
    assert.ok(!JSON.stringify(answer).includes(c2.id) && !JSON.stringify(answer).includes(c2.name));
  }
  assert.equal(
    (await q('SELECT "customerCompanyId" FROM members WHERE id=$1', [inTwo.id])).rows[0].customerCompanyId,
    c2.id,
  );
  assert.deepEqual(await counts(mine), stable);

  // Company and address problems answer with a result, never with data.
  assert.deepEqual((await call({ companyId: randomUUID() })).response, {
    ok: true,
    outcome: 'company_not_found',
    dryRun: false,
  });
  assert.deepEqual((await call({ companyId: foreignCompany.id })).response, {
    ok: true,
    outcome: 'company_not_found',
    dryRun: false,
  });
  assert.deepEqual((await call({ companyId: foreignCompany.id }, true)).response, {
    ok: true,
    outcome: 'company_not_found',
    dryRun: true,
  });
  for (const bad of ['no-es-un-correo', 'a b@example.test', '', 'ana@']) {
    assert.deepEqual((await call({ email: bad })).response, { ok: true, outcome: 'email_invalid', dryRun: false }, bad);
  }
  assert.deepEqual(await counts(mine), stable);
  // The address that exists only in the other workspace is just a new address here.
  const notThere = await call({ email: onlyThere.email.toUpperCase() }, true);
  assert.deepEqual(notThere.response, { ok: true, outcome: 'would_invite', dryRun: true });

  // The invitation is a normal pending one: the reminder job and the sheet treat it as any other.
  assert.equal(await setControlJob(database, access, 'invitation_reminders', true), true);
  let later = new Date(Date.now() + 5 * 24 * 3600 * 1000);
  while (!withinSendingHours(later)) later = new Date(later.getTime() + 3600 * 1000);
  const listed = await listInvitationAccounts(database, mine.ownerId, mine.org, new Date());
  assert.equal(listed.find(item => item.email === `ana.nueva-${run}@example.test`)?.state, 'invited');
  const queuedBefore = (
    await q(
      `SELECT count(*)::int AS n FROM "mailOutbox" WHERE "ownerId"=$1 AND "recipientMemberId"=$2 AND event='invitation_reminder'`,
      [mine.ownerId, row.id],
    )
  ).rows[0].n;
  assert.equal(queuedBefore, 0);
  await enqueueInvitationReminders(database, mine.ownerId, later);
  const reminder = (
    await q(
      `SELECT count(*)::int AS n FROM "mailOutbox" WHERE "ownerId"=$1 AND "recipientMemberId"=$2 AND event='invitation_reminder'`,
      [mine.ownerId, row.id],
    )
  ).rows[0].n;
  assert.equal(reminder, 1, 'El recordatorio de siempre llega a quien invitó el Centro.');

  // A change in the caller's authority aborts the call (403), it is never an outcome.
  await q(`UPDATE members SET role='agent' WHERE id=$1`, [admin.id]);
  await assert.rejects(call({}), error => error.status === 403);
  await q(`UPDATE members SET role='admin' WHERE id=$1`, [admin.id]);

  // 30 real calls a minute per key, in their own counter (dry runs have another one).
  const owner = `control:${mine.ownerId}`;
  const keys = [rateLimitKey(RATE_RULES.controlInvite, owner), rateLimitKey(RATE_RULES.controlInviteDryRun, owner)];
  await q('DELETE FROM "authRateLimit" WHERE key=ANY($1::text[])', [keys]);
  for (let index = 0; index < 30; index++) await consumeRateLimit({ userId: owner }, RATE_RULES.controlInvite);
  await assert.rejects(consumeRateLimit({ userId: owner }, RATE_RULES.controlInvite), error => error.status === 429);
  await consumeRateLimit({ userId: owner }, RATE_RULES.controlInviteDryRun);

  // The other workspace was not touched by any of this.
  const theirs = await counts(other);
  assert.equal(theirs.members, 1);
  assert.equal(theirs.invitations, 0);

  console.log(
    'Centro de control: invitar (dryRun, idempotencia, yaexiste, otra empresa, recordatorios, límite) correcto.',
  );
} finally {
  for (const space of [mine, other]) {
    await q('DELETE FROM "mailOutbox" WHERE "ownerId"=$1', [space.ownerId]);
    await q('DELETE FROM invitations WHERE "ownerId"=$1', [space.ownerId]);
    await q('DELETE FROM members WHERE "ownerId"=$1', [space.ownerId]);
    await q('DELETE FROM "customerCompanies" WHERE "ownerId"=$1', [space.ownerId]);
    await q('DELETE FROM settings WHERE "ownerId"=$1', [space.ownerId]);
  }
  if (users.length) await q('DELETE FROM "authUser" WHERE id=ANY($1::text[])', [users]);
  await q('DELETE FROM "authRateLimit" WHERE key LIKE $1', [`%control:${mine.ownerId}`]);
  await pool.end();
  await getPool().end();
}
