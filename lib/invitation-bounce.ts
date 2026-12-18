import type { PoolClient } from 'pg';
import type { Database } from '../db/database';

/**
 * Called in the delivery-receipt transaction once an outbox row is projected as bounced. When that row was an
 * invitation or a reminder, every active owner/admin gets one `invitation_bounced` alert linking to the account.
 * The reminder job stops on its own (the newest invitation mail is bounced); this only makes the bounce visible.
 * Idempotent: the event key is the bounced outbox row, so repeated or adopted receipts queue nothing new.
 */
export async function notifyInvitationBounce(
  db: Database,
  client: PoolClient,
  outbox: { id: string; ownerId: string },
) {
  const row = (
    await client.query<{ event: string; recipientMemberId: string; bouncedAt: string | null }>(
      'SELECT event, "recipientMemberId", "bouncedAt" FROM "mailOutbox" WHERE id=$1 AND "ownerId"=$2',
      [outbox.id, outbox.ownerId],
    )
  ).rows[0];
  if (!row?.bouncedAt || !['invitation', 'invitation_reminder'].includes(row.event)) return 0;
  const siteUrl = process.env.DAYBOOK_SITE_URL;
  if (!siteUrl) return 0;
  const admins = (
    await client.query<{ id: string }>(
      `SELECT id FROM members WHERE "ownerId"=$1 AND status='active' AND "userId" IS NOT NULL AND role IN ('owner','admin')`,
      [outbox.ownerId],
    )
  ).rows;
  if (!admins.length) return 0;
  const url = new URL('/', siteUrl);
  url.searchParams.set('view', 'team');
  url.searchParams.set('member', row.recipientMemberId);
  const { notificationStatements } = await import('./mail');
  for (const admin of admins)
    for (const statement of notificationStatements(db, {
      ownerId: outbox.ownerId,
      event: 'invitation_bounced',
      eventKey: `outbox-${outbox.id}`,
      recipientMemberId: admin.id,
      actionUrl: url.toString(),
    }))
      await db.execute(statement, client);
  return admins.length;
}
