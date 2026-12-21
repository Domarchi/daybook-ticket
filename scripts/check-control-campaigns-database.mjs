/**
 * Comunicados del Centro de control (E3, migration 0022: lib/control-campaigns.ts) against a real Postgres. Only
 * fictitious @example.test people in a workspace created here; nothing reaches a mail provider (the emails are only
 * queued and their payload is built in memory). The audit trail is immutable, so the workspace and its audit rows
 * stay behind: this check only runs against the disposable CI database.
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
process.env.BETTER_AUTH_SECRET ||= 'daybook-ci-fictitious-database-checks-only';

const campaigns = await import('../lib/control-campaigns.ts');
const { readOptOutToken } = await import('../lib/control-campaigns-model.ts');
const { controlMemberAccess } = await import('../lib/control-access.ts');
const { getDatabase, getPool } = await import('../db/index.ts');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const run = randomUUID().slice(0, 8);
const ownerId = randomUUID();
const org = `qa-campaign-${run}`;
const iso = new Date().toISOString();
const users = [];
const q = (sql, values) => pool.query(sql, values);

async function member(label, role, status, { withUser = false, isTest = false, companyId = null } = {}) {
  const id = randomUUID();
  const email = `qa-campaign-${label}-${run}@example.test`;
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
    `INSERT INTO members(id,"organizationId","ownerId","userId",name,email,role,status,"customerCompanyId","companyAccess","createdAt","updatedAt","isTest")
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'own',$10,$10,$11)`,
    [id, org, ownerId, userId, `QA ${label}`, email, role, status, companyId, iso, isTest],
  );
  return id;
}

const input = (over = {}) => ({
  kind: 'info',
  subject: 'Mantención programada',
  body: 'El sábado entre 08:00 y 10:00 habrá una mantención.\n\nTus datos no se pierden.',
  shortText: 'Mantención sábado 08:00–10:00',
  audience: { type: 'all' },
  channels: { mail: true, portal: true, push: false },
  ...over,
});

try {
  await q('INSERT INTO organizations(id,"ownerId",name,"createdAt") VALUES($1,$2,$3,$4)', [
    org,
    ownerId,
    'QA Comunicados',
    iso,
  ]);
  await seedQaWorkspaceProfiles(pool, [ownerId], iso);
  const company = randomUUID();
  await q(
    'INSERT INTO "customerCompanies"(id,"ownerId","organizationId",name,"createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$5)',
    [company, ownerId, org, 'QA Empresa Norte', iso],
  );
  await member('owner', 'owner', 'active', { withUser: true });
  const admin = await member('admin', 'admin', 'active', { withUser: true });
  const client = await member('cliente', 'client', 'active', { withUser: true, companyId: company });
  const agent = await member('agente', 'agent', 'active', { withUser: true });
  const invited = await member('invitada', 'client', 'invited');
  const tester = await member('prueba', 'client', 'active', { withUser: true, isTest: true });
  const revoked = await member('revocada', 'client', 'revoked');
  const optedOut = await member('baja', 'client', 'active', { withUser: true });
  await q('INSERT INTO "communicationOptOuts"("ownerId","memberId","optedOutAt") VALUES($1,$2,$3)', [
    ownerId,
    optedOut,
    iso,
  ]);

  const access = await controlMemberAccess(admin);
  const database = getDatabase();
  assert.equal(await campaigns.campaignsAvailable(database), true);

  // Preview: informative skips the opt-out; portal only for active accounts; test and revoked never.
  const preview = await campaigns.previewCampaign(database, access, input());
  // owner, admin, client, agent, invited  (tester, revoked, optedOut excluded)
  assert.equal(preview.audience, 5);
  assert.equal(preview.mail, 5);
  assert.equal(preview.portal, 4);
  assert.deepEqual(preview.excluded, { test: 1, revoked: 1, opted_out: 1 });
  const service = await campaigns.previewCampaign(database, access, input({ kind: 'service' }));
  assert.equal(service.audience, 6);
  const byCompany = await campaigns.previewCampaign(
    database,
    access,
    input({ audience: { type: 'company', companyId: company } }),
  );
  assert.equal(byCompany.audience, 1);
  assert.equal(preview.sendingEnabled, false);

  // Sending is off until the deployment turns it on.
  delete process.env.DAYBOOK_CAMPAIGNS_ENABLED;
  await assert.rejects(campaigns.createCampaign(database, access, input()), /apagados/);
  assert.equal(await campaigns.dispatchDueCampaigns(database, ownerId), 0);
  process.env.DAYBOOK_CAMPAIGNS_ENABLED = '1';

  // A scheduled one waits; a «now» one is dispatched by the tick.
  const later = await campaigns.createCampaign(
    database,
    access,
    input({ scheduledAt: new Date(Date.now() + 3600 * 1000).toISOString() }),
  );
  const now = await campaigns.createCampaign(database, access, input());
  assert.equal(await campaigns.dispatchDueCampaigns(database, ownerId), 1);
  const recipients = await q(
    'SELECT "memberId","mailOutboxId" FROM "controlCampaignRecipients" WHERE "campaignId"=$1',
    [now],
  );
  assert.equal(recipients.rows.length, 5);
  assert.ok(recipients.rows.every(row => row.mailOutboxId));
  assert.ok(!recipients.rows.some(row => [tester, revoked, optedOut].includes(row.memberId)));
  const outbox = await q(`SELECT id,"eventKey",environment FROM "mailOutbox" WHERE "ownerId"=$1 AND event='campaign'`, [
    ownerId,
  ]);
  assert.equal(outbox.rows.length, 5);
  assert.equal((await q('SELECT status FROM "controlCampaigns" WHERE id=$1', [later])).rows[0].status, 'scheduled');

  // The email, built at send time: subject, greeting and an opt-out link that works.
  const row = { ...outbox.rows[0], ownerId };
  assert.equal(await campaigns.isCampaignMailEligible(database, row), true);
  const recipientId = recipients.rows.find(r => r.mailOutboxId === row.id).memberId;
  const payload = await campaigns.campaignMailPayload(
    database,
    row,
    { id: recipientId, email: 'qa@example.test' },
    'Daybook Ticket <tickets@example.test>',
    'https://ticket.example.test',
    { brandName: 'QA Comunicados', home: '/' },
  );
  assert.equal(payload.subject, 'Mantención programada');
  assert.match(payload.text, /^Hola QA/);
  const link = /https:\/\/ticket\.example\.test\/baja\?t=([^\s]+)/.exec(payload.text);
  assert.ok(link, 'informative emails carry the opt-out link');
  const subject = readOptOutToken(process.env.BETTER_AUTH_SECRET, decodeURIComponent(link[1]));
  assert.deepEqual(subject, { ownerId, memberId: recipientId });
  assert.equal(readOptOutToken(process.env.BETTER_AUTH_SECRET, decodeURIComponent(link[1]).slice(0, -2) + 'xx'), null);

  // Portal: shown to active recipients, marked seen, gone after «Entendido».
  const clientAccess = { ownerId, member: { id: client } };
  const notices = await campaigns.portalNotices(database, clientAccess);
  assert.deepEqual(
    notices.map(n => n.id),
    [now],
  );
  await campaigns.dismissPortalNotice(database, clientAccess, now);
  assert.deepEqual(await campaigns.portalNotices(database, clientAccess), []);
  assert.deepEqual(await campaigns.portalNotices(database, { ownerId, member: { id: optedOut } }), []);

  // Opting out while the email waits: that informative email is dropped and would not be sent anyway.
  const clientRow = { ...outbox.rows.find(o => o.eventKey.endsWith(`:${client}`)), ownerId };
  assert.equal(await campaigns.recordOptOut(database, ownerId, client), true);
  assert.equal(await campaigns.isCampaignMailEligible(database, clientRow), false);
  assert.equal((await q('SELECT status FROM "mailOutbox" WHERE id=$1', [clientRow.id])).rows[0].status, 'cancelled');

  // Tracking and cancellation: queued emails stop and the notice ends.
  const list = await campaigns.listCampaigns(database, access);
  const sent = list.find(c => c.id === now);
  assert.equal(sent.recipientCount, 5);
  assert.equal(sent.tracking.mailQueued, 4);
  assert.equal(sent.tracking.portalSeen, 1);
  assert.equal(sent.tracking.portalDismissed, 1);
  assert.equal(await campaigns.cancelCampaign(database, access, now), 'cancelled');
  const cancelled = await q(
    `SELECT COUNT(*)::integer AS n FROM "mailOutbox" WHERE "ownerId"=$1 AND event='campaign' AND status='cancelled'`,
    [ownerId],
  );
  assert.equal(cancelled.rows[0].n, 5);
  assert.equal(await campaigns.isCampaignMailEligible(database, row), false);
  assert.deepEqual(await campaigns.portalNotices(database, { ownerId, member: { id: agent } }), []);
  await campaigns.cancelCampaign(database, access, later);

  // A lasting refusal (here the monthly mail quota) ends the campaign as failed instead of blocking the next ones.
  await q(`UPDATE "workspaceProfiles" SET "limitsJson"=$2 WHERE "ownerId"=$1`, [
    ownerId,
    JSON.stringify({
      members: 200,
      ticketsMonthly: 10000,
      messagesMonthly: 100000,
      storageBytes: 10737418240,
      mailMonthly: 1,
    }),
  ]);
  const blocked = await campaigns.createCampaign(database, access, input({ kind: 'service' }));
  const after = await campaigns.createCampaign(
    database,
    access,
    input({ kind: 'service', channels: { mail: false, portal: true, push: false } }),
  );
  assert.equal(await campaigns.dispatchDueCampaigns(database, ownerId), 1);
  const states = await q('SELECT id, status, "failureCode" FROM "controlCampaigns" WHERE id = ANY($1::text[])', [
    [blocked, after],
  ]);
  const byId = Object.fromEntries(states.rows.map(r => [r.id, r]));
  assert.equal(byId[blocked].status, 'failed');
  assert.equal(byId[blocked].failureCode, 'workspace_quota_exceeded');
  assert.equal(byId[after].status, 'sent');

  // Opt-out by link is idempotent and only for this workspace's people.
  assert.equal(await campaigns.recordOptOut(database, ownerId, invited), true);
  assert.equal(await campaigns.recordOptOut(database, ownerId, invited), true);
  assert.equal(await campaigns.recordOptOut(database, randomUUID(), invited), false);

  await assert.rejects(
    campaigns.createCampaign(database, access, input({ audience: { type: 'company', companyId: randomUUID() } })),
    /empresa/,
  );
  console.log(
    'Comunicados: vista previa, apagado, programación, despacho, correo con baja, portal, seguimiento y cancelación correctos.',
  );
} finally {
  await q('DELETE FROM "controlCampaignRecipients" WHERE "ownerId"=$1', [ownerId]);
  await q('DELETE FROM "controlCampaigns" WHERE "ownerId"=$1', [ownerId]);
  await q('DELETE FROM "communicationOptOuts" WHERE "ownerId"=$1', [ownerId]);
  await q('DELETE FROM "mailOutbox" WHERE "ownerId"=$1', [ownerId]);
  await q('DELETE FROM members WHERE "ownerId"=$1', [ownerId]);
  await q('DELETE FROM "customerCompanies" WHERE "ownerId"=$1', [ownerId]);
  if (users.length) await q('DELETE FROM "authUser" WHERE id=ANY($1::text[])', [users]);
  await pool.end();
  await getPool().end();
}
