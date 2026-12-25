import type { PoolClient } from 'pg';
import { ApiError } from './server';
import { checkMemberChange, type AccessContext, type MemberRecord } from './access';
import { recordSecurityEvent } from './security';

/** What the workspace keeps instead of the person's name in tickets, messages and history. */
export const ERASED_NAME = 'Persona eliminada';

/** A unique address that can never receive mail (RFC 2606 `.invalid`), so the per-workspace email stays unique. */
export function erasedEmail(memberId: string): string {
  return `eliminada-${memberId.toLowerCase()}@eliminada.invalid`;
}

/** The text the administrator types to confirm: the action cannot be undone. */
export const ERASE_CONFIRMATION = 'ELIMINAR';

export type ErasureResult = {
  memberId: string;
  /** The global identity (password, second factor, sessions) was removed too: the person had no other workspace. */
  identityDeleted: boolean;
  tickets: number;
  messages: number;
};

/**
 * Deletes a person's account in this workspace and anonymizes their personal data, as promised on /eliminar-cuenta.
 *
 * - The membership stays as an anonymous, revoked row (tickets, messages and history keep pointing at it; most tables
 *   refer to members without ON DELETE), with name, email and phone replaced.
 * - The copies of the name and email in tickets, messages, ticket history, form registrations and equipment are
 *   replaced or cleared; pending invitations, alerts, push devices, followers, saved views and presence are removed.
 * - If the person has no other workspace, their identity is deleted: sessions (sign-out everywhere), password, second
 *   factor, reset links, preferences and the user itself. With other workspaces it is only detached from this one.
 * - What they wrote and attached in tickets stays as the company's record, without their name. The security audit is
 *   append-only by design and keeps its entries; this action is recorded there too.
 */
export async function eraseMemberInTransaction(
  tx: Pick<PoolClient, 'query'>,
  access: AccessContext,
  memberId: string,
  now = new Date().toISOString(),
): Promise<ErasureResult> {
  const member = (
    await tx.query<MemberRecord & { userId: string | null }>(
      'SELECT * FROM members WHERE id=$1 AND "organizationId"=$2 AND "ownerId"=$3 FOR UPDATE',
      [memberId, access.organizationId, access.ownerId],
    )
  ).rows[0];
  if (!member) throw new ApiError(404, 'Esta cuenta no está disponible.');
  // The same rules as revoking: never the owner, never oneself, administrators only by the owner.
  checkMemberChange(access, member, { status: 'revoked' });
  if (member.name === ERASED_NAME && member.email === erasedEmail(member.id))
    throw new ApiError(409, 'Esta cuenta ya fue eliminada.');

  const owner = access.ownerId,
    email = erasedEmail(member.id),
    previousEmail = member.email.toLowerCase(),
    userId = member.userId;

  // F1: the job title and area are personal data too, and the category goes back to the default.
  await tx.query(
    `UPDATE members SET status='revoked', name=$1, email=$2, phone=NULL, "phoneConfirmedAt"=NULL, "userId"=NULL, "updatedAt"=$3,
      "userTier"='normal', "jobTitle"=NULL, "areaId"=NULL
      WHERE id=$4 AND "ownerId"=$5`,
    [ERASED_NAME, email, now, member.id, owner],
  );
  await tx.query('DELETE FROM invitations WHERE "memberId"=$1 AND "ownerId"=$2', [member.id, owner]);

  // F2 r2 (I-2, spec §3 L72, decided by the coordinator): the whole requester snapshot of their tickets is anonymized —
  // job title, area and category — so nothing of their category is left either. The priority and its source stay:
  // they are the ticket's, and the SLA outcome already froze the creation's priority (ticketSlaOutcomes).
  const tickets = await tx.query(
    `UPDATE tickets SET "requesterName"=$1, "requesterEmail"=$2, "requesterJobTitle"=NULL, "requesterTier"=NULL, "requesterAreaId"=NULL, "requesterAreaName"=NULL, "updatedAt"=$3, version=version+1 WHERE "ownerId"=$4 AND "requesterMemberId"=$5`,
    [ERASED_NAME, email, now, owner, member.id],
  );
  // F2 r2 (I-2): creations stored before F2 r2 kept the full ticket row in operations."resultJson" (the table is never
  // purged and goes into backups). The snapshot keys leave the stored creation of each of their tickets: found by
  // primary key (operationId = the ticket's creationKey) within this workspace, so it rewrites only their rows, never
  // the table. New creations no longer store them (lib/ticket-mutations.ts storedTicketResult). The name and the email
  // in those rows predate F2 and are not touched here (a replay answers them from the live ticket).
  await tx.query(
    `UPDATE operations o SET "resultJson"=(o."resultJson"::jsonb #- '{ticket,requesterJobTitle}' #- '{ticket,requesterTier}' #- '{ticket,requesterAreaId}' #- '{ticket,requesterAreaName}')::text
      FROM tickets t WHERE t."ownerId"=$1 AND t."requesterMemberId"=$2
      AND o."operationId"=t."creationKey" AND o."ownerId"=$1 AND o.kind='ticket' AND o."resultJson"<>'null'
      AND (o."resultJson"::jsonb->'ticket') ?| ARRAY['requesterJobTitle','requesterTier','requesterAreaId','requesterAreaName']`,
    [owner, member.id],
  );
  // F2 r4 (I-2b): survey answers stored before F2 r4 kept the full ticket row (SELECT *), with the snapshot, name and
  // email of its requester. Only the requester answers the survey (lib/satisfaction.ts), so they are this person's
  // operations: found by the index operations_scope (ownerId, memberId, kind), never a scan of the table. Each is
  // reduced to what the new ones keep — { ticket: { id }, satisfaction } (lib/ticket-mutations.ts
  // storedSatisfactionResult) — so a replay still locks the ticket by its id and re-checks the ACL. Only rows with a
  // numeric id and something more than it are rewritten; a new, already clean or in-progress ('null') row is not.
  await tx.query(
    `UPDATE operations o SET "resultJson"=jsonb_build_object('ticket', jsonb_build_object('id', o."resultJson"::jsonb->'ticket'->'id'), 'satisfaction', o."resultJson"::jsonb->'satisfaction')::text
      WHERE o."ownerId"=$1 AND o."memberId"=$2 AND o.kind='satisfaction' AND o."resultJson"<>'null'
      AND jsonb_typeof(o."resultJson"::jsonb->'ticket'->'id')='number'
      AND (o."resultJson"::jsonb->'ticket') - 'id' <> '{}'::jsonb`,
    [owner, member.id],
  );
  await tx.query(`UPDATE tickets SET assignee=$1, version=version+1 WHERE "ownerId"=$2 AND "assigneeMemberId"=$3`, [
    ERASED_NAME,
    owner,
    member.id,
  ]);
  const messages = await tx.query(`UPDATE messages SET author=$1 WHERE "ownerId"=$2 AND "authorMemberId"=$3`, [
    ERASED_NAME,
    owner,
    member.id,
  ]);
  await tx.query(`UPDATE "ticketEvents" SET "actorName"=$1 WHERE "ownerId"=$2 AND "actorMemberId"=$3`, [
    ERASED_NAME,
    owner,
    member.id,
  ]);
  await tx.query(
    `UPDATE "accessRequests" SET name=$1, email=NULL, phone=NULL, "jobTitle"=NULL, "updatedAt"=$2, version=version+1
      WHERE "ownerId"=$3 AND ("memberId"=$4 OR lower(email)=$5)`,
    [ERASED_NAME, now, owner, member.id, previousEmail],
  );
  await tx.query(
    `UPDATE "customerAssets" SET "assignedContactMemberId"=NULL, "updatedAt"=$1, version=version+1 WHERE "ownerId"=$2 AND "assignedContactMemberId"=$3`,
    [now, owner, member.id],
  );

  // Alerts not sent yet are cancelled, as when an account is revoked; devices that received push go away.
  await tx.query(
    `UPDATE "mailOutbox" SET status='cancelled',"updatedAt"=$1,"nextAttemptAt"=NULL
      WHERE "ownerId"=$2 AND "recipientMemberId"=$3 AND status IN ('queued','awaiting_configuration')`,
    [now, owner, member.id],
  );
  await tx.query(
    `DELETE FROM "pushDeliveries" WHERE "ownerId"=$1 AND "subscriptionId" IN (SELECT id FROM "pushSubscriptions" WHERE "ownerId"=$1 AND "memberId"=$2)`,
    [owner, member.id],
  );
  await tx.query('DELETE FROM "pushSubscriptions" WHERE "ownerId"=$1 AND "memberId"=$2', [owner, member.id]);
  for (const table of ['ticketFollowers', 'savedTicketViews', 'ticketPresence', 'agentAvailability'])
    await tx.query(`DELETE FROM "${table}" WHERE "ownerId"=$1 AND "memberId"=$2`, [owner, member.id]);

  let identityDeleted = false;
  if (userId) {
    const elsewhere = await tx.query('SELECT 1 FROM members WHERE "userId"=$1 LIMIT 1', [userId]);
    if (!elsewhere.rows.length) {
      // Reset links and rate-limit keys name the user only in text; the rest goes with the user (ON DELETE CASCADE),
      // except preferences, which refer to it without cascade.
      await tx.query('DELETE FROM "authVerification" WHERE value=$1', [userId]);
      await tx.query('DELETE FROM "authRateLimit" WHERE key LIKE $1', [`%:${userId}`]);
      await tx.query('DELETE FROM "userPreferences" WHERE "userId"=$1', [userId]);
      await tx.query('DELETE FROM "authUser" WHERE id=$1', [userId]);
      identityDeleted = true;
    }
  }

  await recordSecurityEvent(tx, access, 'member_permissions_changed', member.id);
  return { memberId: member.id, identityDeleted, tickets: tickets.rowCount ?? 0, messages: messages.rowCount ?? 0 };
}
