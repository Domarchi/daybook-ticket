/**
 * Centro de control, cuentas (E1: lib/control-accounts.ts and lib/control-access.ts) against a real Postgres. Only
 * fictitious @example.test people in a workspace created here; at the end everything is deleted except that workspace
 * and its audit rows (the audit trail cannot be changed or deleted, by design).
 * Nothing reaches a mail provider: the outbox rows are only queued.
 */
import { seedQaWorkspaceProfiles } from './qa-workspace-profile.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { databaseCheckCi } from './database-check-target.mjs';

// The library commits its own transactions and the audit trail is immutable, so the fictitious workspace and its
// audit rows stay behind: this check only runs against the disposable CI database, never against QA.
const databaseCi = databaseCheckCi();
if (!databaseCi) {
  console.log('Solo corre en la base desechable del CI (DAYBOOK_DATABASE_CI=1).');
  process.exit(0);
}
for (const name of ['RESEND_API_KEY', 'RESEND_INBOUND_API_KEY', 'VAPID_PRIVATE_KEY']) assert.ok(!process.env[name]);
process.env.DAYBOOK_SITE_URL ||= 'http://127.0.0.1:5176';

const { listControlAccounts, previewResend, sendResend, correctInvitationEmail } =
  await import('../lib/control-accounts.ts');
const { consumeControlNonce, controlMemberAccess } = await import('../lib/control-access.ts');
const { listControlJobs, setControlJob } = await import('../lib/control-jobs.ts');
const { getDatabase, getPool } = await import('../db/index.ts');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const run = randomUUID().slice(0, 8);
const ownerId = randomUUID();
const org = `qa-control-${run}`;
const now = new Date();
const iso = now.toISOString();
const past = new Date(now.getTime() - 5 * 24 * 3600 * 1000).toISOString();
const future = new Date(now.getTime() + 2 * 24 * 3600 * 1000).toISOString();
const users = [];
const nonces = [];
const q = (sql, values) => pool.query(sql, values);

async function member(label, role, status, { withUser = false, isTest = false } = {}) {
  const id = randomUUID();
  const email = `qa-control-${label}-${run}@example.test`;
  let userId = null;
  if (withUser) {
    userId = randomUUID();
    users.push(userId);
    await q(
      'INSERT INTO "authUser"(id,name,email,"emailVerified","twoFactorEnabled","createdAt","updatedAt") VALUES($1,$2,$3,true,false,$4,$4)',
      [userId, `QA ${label}`, email, iso],
    );
  }
  await q(
    `INSERT INTO members(id,"organizationId","ownerId","userId",name,email,role,status,"companyAccess","createdAt","updatedAt","isTest")
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,'own',$9,$9,$10)`,
    [id, org, ownerId, userId, `QA ${label}`, email, role, status, iso, isTest],
  );
  return { id, email };
}

async function invitation(memberId, expiresAt) {
  await q('INSERT INTO invitations("memberId","ownerId","tokenHash","expiresAt","createdAt") VALUES($1,$2,$3,$4,$5)', [
    memberId,
    ownerId,
    randomUUID().replaceAll('-', '').padEnd(64, '0'),
    expiresAt,
    past,
  ]);
}

async function mail(memberId, { bounced = false } = {}) {
  await q(
    `INSERT INTO "mailOutbox"(id,"ownerId","eventKey",event,"recipientMemberId",status,attempts,"createdAt","updatedAt","bouncedAt")
     VALUES($1,$2,$3,'invitation',$4,'sent',1,$5,$5,$6)`,
    [randomUUID(), ownerId, `qa-control:${randomUUID()}`, memberId, past, bounced ? past : null],
  );
}

try {
  await q('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,$3,$4)', [
    org,
    ownerId,
    'QA Centro de control',
    iso,
  ]);
  await seedQaWorkspaceProfiles(pool, [ownerId], iso);
  await member('owner', 'owner', 'active', { withUser: true });
  const admin = await member('admin', 'admin', 'active', { withUser: true });
  const active = await member('activa', 'client', 'active', { withUser: true });
  const invited = await member('invitada', 'client', 'invited');
  const expired = await member('vencida', 'client', 'invited');
  const bounced = await member('rebotada', 'client', 'invited');
  const tester = await member('prueba', 'client', 'invited', { isTest: true });
  // An administrator's pending invitation: only the owner may renew or redirect it (checkMemberChange).
  const invitedAdmin = await member('admin-invitado', 'admin', 'invited');
  await invitation(invited.id, future);
  await invitation(expired.id, past);
  await invitation(bounced.id, future);
  await invitation(tester.id, past);
  await invitation(invitedAdmin.id, past);
  await mail(invited.id);
  await mail(expired.id);
  await mail(bounced.id, { bounced: true });

  // Authority: an agent or an unknown id is refused; the admin is accepted.
  await assert.rejects(controlMemberAccess(randomUUID()), /ya no administra/);
  const access = await controlMemberAccess(admin.id);
  assert.equal(access.ownerId, ownerId);
  assert.equal(access.organizationId, org);

  const database = getDatabase();
  const accounts = await listControlAccounts(database, access);
  const state = Object.fromEntries(accounts.map(a => [a.id, a.state]));
  assert.equal(state[active.id], 'active');
  assert.equal(state[invited.id], 'invited');
  assert.equal(state[expired.id], 'expired');
  assert.equal(state[bounced.id], 'bounced');
  assert.equal(accounts.find(a => a.id === tester.id).isTest, true);
  for (const account of accounts) assert.ok(!('tokenHash' in account) && !('phone' in account));

  const preview = await previewResend(database, access, null);
  assert.deepEqual(preview.recipients.map(r => r.id).sort(), [invited.id, expired.id].sort());
  assert.deepEqual(
    preview.excluded.map(e => [e.id, e.reason]).sort(),
    [
      [bounced.id, 'bounced'],
      [tester.id, 'test'],
      [invitedAdmin.id, 'admin'],
    ].sort(),
  );

  // Sending: only what was confirmed and still qualifies; the active account and the test account are skipped.
  const sent = await sendResend(database, access, [invited.id, expired.id, active.id, tester.id, invitedAdmin.id]);
  assert.deepEqual(sent.queued.sort(), [invited.id, expired.id].sort());
  assert.deepEqual(sent.skipped.sort(), [active.id, tester.id, invitedAdmin.id].sort());
  // A second click right away sends nothing new.
  const again = await sendResend(database, access, [invited.id, expired.id]);
  assert.deepEqual(again.queued, []);
  const queued = await q(
    `SELECT "recipientMemberId" FROM "mailOutbox" WHERE "ownerId"=$1 AND event='invitation' AND status IN ('queued','awaiting_configuration')`,
    [ownerId],
  );
  assert.deepEqual(queued.rows.map(r => r.recipientMemberId).sort(), [invited.id, expired.id].sort());
  const renewed = await q('SELECT "expiresAt" FROM invitations WHERE "memberId"=$1', [expired.id]);
  assert.ok(Date.parse(renewed.rows[0].expiresAt) > Date.now());
  const audit = await q(`SELECT "targetId","actorName" FROM "securityAudit" WHERE "ownerId"=$1`, [ownerId]);
  assert.deepEqual(
    audit.rows.map(r => r.targetId).sort(),
    [`control:invitations_resent:${invited.id}`, `control:invitations_resent:${expired.id}`].sort(),
  );
  assert.match(audit.rows[0].actorName, /Centro de control/);
  await assert.rejects(sendResend(database, access, []), /No hay personas/);

  // Correcting a bounced address: same address refused, a taken one refused, a new one reinvites.
  await assert.rejects(correctInvitationEmail(database, access, bounced.id, bounced.email), /mismo correo/);
  await assert.rejects(correctInvitationEmail(database, access, bounced.id, invited.email), /otra persona/);
  await assert.rejects(
    correctInvitationEmail(database, access, active.id, `nueva-${run}@example.test`),
    /nadie ha aceptado/,
  );
  await assert.rejects(correctInvitationEmail(database, access, tester.id, `t-${run}@example.test`), /prueba/);
  await assert.rejects(correctInvitationEmail(database, access, invited.id, `i-${run}@example.test`), /rebotó/);
  await mail(invitedAdmin.id, { bounced: true });
  await assert.rejects(
    correctInvitationEmail(database, access, invitedAdmin.id, `a-${run}@example.test`),
    /administradores/,
  );
  const fixed = `qa-control-corregida-${run}@example.test`;
  await correctInvitationEmail(database, access, bounced.id, fixed);
  assert.equal((await q('SELECT email FROM members WHERE id=$1', [bounced.id])).rows[0].email, fixed);
  const after = await listControlAccounts(database, access);
  assert.equal(after.find(a => a.id === bounced.id).state, 'invited');

  // A change in the caller's authority aborts the call (403), it is never reported as «skipped».
  const late = await member('tardia', 'client', 'invited');
  await invitation(late.id, past);
  await mail(late.id);
  await q(`UPDATE members SET role='agent' WHERE id=$1`, [admin.id]);
  await assert.rejects(sendResend(database, access, [late.id]), /acceso|administr|permis/i);
  await q(`UPDATE members SET role='admin' WHERE id=$1`, [admin.id]);

  // Jobs (E2): the list reads the workspace's own state and only the reminders switch changes, with an audit row.
  const jobs = await listControlJobs(database, access);
  const reminders = jobs.find(job => job.id === 'invitation_reminders');
  assert.equal(reminders.enabled, false);
  assert.equal(reminders.switchable, true);
  assert.ok(jobs.filter(job => job.id !== 'invitation_reminders').every(job => job.switchable === false));
  assert.equal(typeof reminders.dueNow, 'number');
  assert.equal(await setControlJob(database, access, 'invitation_reminders', true), true);
  const settingsRow = await q('SELECT data FROM settings WHERE "ownerId"=$1', [ownerId]);
  assert.equal(JSON.parse(settingsRow.rows[0].data).invitationReminders, true);
  assert.equal((await listControlJobs(database, access)).find(job => job.id === 'invitation_reminders').enabled, true);
  await setControlJob(database, access, 'invitation_reminders', true);
  const switches = await q(
    `SELECT "targetId" FROM "securityAudit" WHERE "ownerId"=$1 AND "targetId" LIKE 'control:setting_changed:%'`,
    [ownerId],
  );
  assert.deepEqual(
    switches.rows.map(r => r.targetId),
    ['control:setting_changed:invitation_reminders:on'],
  );

  // Replay protection: a nonce works once.
  const nonce = `qa-control-${randomUUID().replaceAll('-', '')}`.slice(0, 40);
  nonces.push(nonce);
  assert.equal(await consumeControlNonce(nonce, Date.now()), true);
  assert.equal(await consumeControlNonce(nonce, Date.now()), false);

  console.log(
    'Centro de control: cuentas (listado, vista previa, reenvío, corrección), tareas y anti-repetición correctos.',
  );
} finally {
  await q('DELETE FROM "mailOutbox" WHERE "ownerId"=$1', [ownerId]);
  await q('DELETE FROM invitations WHERE "ownerId"=$1', [ownerId]);
  await q('DELETE FROM members WHERE "ownerId"=$1', [ownerId]);
  await q('DELETE FROM settings WHERE "ownerId"=$1', [ownerId]);
  if (users.length) await q('DELETE FROM "authUser" WHERE id=ANY($1::text[])', [users]);
  for (const nonce of nonces) await q('DELETE FROM "authRateLimit" WHERE key=$1', [`daybook-control-nonce:${nonce}`]);
  await pool.end();
  await getPool().end();
}
