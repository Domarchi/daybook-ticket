import type { PoolClient } from 'pg';
import type { Database } from '../db/database';
import { checkMemberChange, type AccessContext, type MemberRecord } from './access';
import { lockControlAccess, recordControlAudit } from './control-access';
import { planResend, RESEND_MAX_PER_CALL, type ControlAccount, type ResendPreview } from './control-accounts-model';
import { invitationMails } from './invitation-reminders';
import { invitationAccountState, latestInvitationBounced, remindersSent } from './invitation-reminders-model';
import { prepareInvitation } from './invitations';
import { notificationStatements } from './mail';
import { logEvent } from './log';
import { ApiError } from './server';
import { acquireTicketWorkLock } from './work-lock';

/**
 * Accounts as the Centro de control sees them (E1). Same states as the «Cuentas Daybook» sheet
 * (lib/invitation-reminders.ts), plus the member id for actions, the role, the company and the test flag.
 */
export async function listControlAccounts(
  database: Database,
  access: AccessContext,
  now: Date = new Date(),
  ids: string[] | null = null,
): Promise<ControlAccount[]> {
  const members = (
    await database
      .prepare(
        `SELECT m.id, m.email, m.name, m.role, m.status, m."userId", COALESCE(m."isTest", false) AS "isTest",
          c.name AS "companyName", i."expiresAt"
        FROM members m
        LEFT JOIN invitations i ON i."memberId"=m.id AND i."ownerId"=m."ownerId" AND i."acceptedAt" IS NULL
        LEFT JOIN "customerCompanies" c ON c.id=m."customerCompanyId" AND c."ownerId"=m."ownerId"
        WHERE m."ownerId"=$1 AND m."organizationId"=$2 AND ($3::jsonb IS NULL OR m.id IN (SELECT jsonb_array_elements_text($3::jsonb)))
        ORDER BY lower(m.email) LIMIT 2000`,
      )
      .bind(access.ownerId, access.organizationId, ids ? JSON.stringify(ids) : null)
      .all<{
        id: string;
        email: string;
        name: string;
        role: string;
        status: string;
        userId: string | null;
        isTest: boolean;
        companyName: string | null;
        expiresAt: string | null;
      }>()
  ).results;
  const mails = await invitationMails(
    database,
    access.ownerId,
    members.filter(member => member.status === 'invited').map(member => member.id),
  );
  return members.map(member => {
    const records = mails.get(member.id) || [];
    const state = invitationAccountState(
      member,
      member.expiresAt ? { expiresAt: member.expiresAt } : null,
      records,
      now,
    );
    const sorted = [...records]
      .filter(mail => mail.status !== 'cancelled')
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return {
      id: member.id,
      name: member.name,
      email: member.email,
      role: member.role,
      companyName: member.companyName,
      isTest: Boolean(member.isTest),
      state,
      expiresAt: state === 'invited' || state === 'expired' ? member.expiresAt : null,
      remindersSent: remindersSent(records),
      lastEmailAt: sorted[0]?.createdAt ?? null,
      bouncedAt: sorted[0]?.bouncedAt ?? null,
    };
  });
}

export async function previewResend(
  database: Database,
  access: AccessContext,
  ids: string[] | null,
): Promise<ResendPreview> {
  return planResend(await listControlAccounts(database, access, new Date(), ids), ids, access.role);
}

/** Renews one pending invitation and queues its email, exactly as «Renovar invitación» does in the team panel. */
async function reinvite(database: Database, tx: PoolClient, access: AccessContext, memberId: string) {
  const invitation = await prepareInvitation(database, access.ownerId, memberId);
  await database.execute(invitation.statement, tx);
  await tx.query(
    `UPDATE "mailOutbox" SET status='cancelled',"updatedAt"=$1,"nextAttemptAt"=NULL WHERE "ownerId"=$2 AND "recipientMemberId"=$3 AND event IN ('invitation','invitation_reminder') AND status IN ('queued','awaiting_configuration')`,
    [new Date().toISOString(), access.ownerId, memberId],
  );
  for (const statement of notificationStatements(database, {
    ownerId: access.ownerId,
    event: 'invitation',
    eventKey: `control:${crypto.randomUUID()}:${memberId}`,
    recipientMemberId: memberId,
    actionUrl: invitation.url,
    expiresAt: invitation.expiresAt,
  }))
    await database.execute(statement, tx);
}

const EMAIL = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
/** A second click within this window does not send a second email to the same person. */
const RECENT_INVITATION_MS = 10 * 60 * 1000;

async function invitationMailsInTransaction(tx: PoolClient, access: AccessContext, memberId: string) {
  return (
    await tx.query<{
      event: 'invitation' | 'invitation_reminder';
      status: string;
      createdAt: string;
      bouncedAt: string | null;
    }>(
      `SELECT event, status, "createdAt", "bouncedAt" FROM "mailOutbox" WHERE "ownerId"=$1 AND "recipientMemberId"=$2 AND event IN ('invitation','invitation_reminder')`,
      [access.ownerId, memberId],
    )
  ).rows;
}

async function lockPendingMember(tx: PoolClient, access: AccessContext, memberId: string) {
  return (
    await tx.query<MemberRecord & { isTest: boolean }>(
      `SELECT * FROM members WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3 FOR UPDATE`,
      [memberId, access.ownerId, access.organizationId],
    )
  ).rows[0];
}

/**
 * Sends to the ids the owner confirmed in the preview. Each one is re-checked under the work lock (the person may
 * have activated, bounced or been revoked meanwhile); the ones that no longer qualify are reported, not sent.
 */
export async function sendResend(
  database: Database,
  access: AccessContext,
  ids: string[],
): Promise<{ queued: string[]; skipped: string[] }> {
  if (!ids.length) throw new ApiError(400, 'No hay personas seleccionadas.');
  if (ids.length > RESEND_MAX_PER_CALL)
    throw new ApiError(400, `Envía como máximo ${RESEND_MAX_PER_CALL} invitaciones por vez.`);
  const plan = await previewResend(database, access, ids);
  const eligible = new Set(plan.recipients.map(recipient => recipient.id));
  const queued: string[] = [];
  const skipped = ids.filter(id => !eligible.has(id));
  for (const id of eligible) {
    let sent = false;
    try {
      sent = await database.transaction(async tx => {
        await acquireTicketWorkLock(tx, access.ownerId);
        const fresh = await lockControlAccess(tx, access);
        const member = await lockPendingMember(tx, fresh, id);
        if (!member || member.status !== 'invited' || member.userId || member.isTest || !EMAIL.test(member.email))
          return false;
        // The same rule as the team panel: only the owner manages administrators.
        checkMemberChange(fresh, member, {});
        const mails = await invitationMailsInTransaction(tx, fresh, id);
        if (latestInvitationBounced(mails)) return false;
        if (
          mails.some(
            mail => mail.status !== 'cancelled' && Date.now() - Date.parse(mail.createdAt) < RECENT_INVITATION_MS,
          )
        )
          return false;
        await reinvite(database, tx, fresh, id);
        await recordControlAudit(tx, fresh, 'invitations_resent', id);
        return true;
      });
    } catch (error) {
      // One person's refusal (permissions, paused workspace) never hides the others: it is reported as skipped.
      if (!(error instanceof ApiError)) throw error;
      logEvent('warn', 'control_resend_skipped', { status: error.status });
    }
    (sent ? queued : skipped).push(id);
  }
  return { queued, skipped };
}

/**
 * Fixes the address of an invitation that bounced and sends a new one. Only for people who never activated: an
 * active account changes its own email through sign-in, never from here.
 */
export async function correctInvitationEmail(
  database: Database,
  access: AccessContext,
  memberId: string,
  email: string,
): Promise<void> {
  await database.transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = await lockControlAccess(tx, access);
    const member = await lockPendingMember(tx, fresh, memberId);
    if (!member) throw new ApiError(404, 'La cuenta no está disponible.');
    if (member.isTest) throw new ApiError(400, 'Las cuentas de prueba no se corrigen desde el Centro de control.');
    if (member.status !== 'invited' || member.userId)
      throw new ApiError(400, 'Solo se corrige el correo de invitaciones que nadie ha aceptado.');
    checkMemberChange(fresh, member, {});
    if (!latestInvitationBounced(await invitationMailsInTransaction(tx, fresh, memberId)))
      throw new ApiError(400, 'Solo se corrige el correo de una invitación que rebotó.');
    if (member.email.toLowerCase() === email)
      throw new ApiError(400, 'Es el mismo correo que rebotó. Escribe el correcto.');
    const taken = await tx.query('SELECT 1 FROM members WHERE "organizationId"=$1 AND lower(email)=$2 AND id<>$3', [
      fresh.organizationId,
      email,
      memberId,
    ]);
    if (taken.rowCount) throw new ApiError(409, 'Ese correo ya pertenece a otra persona de este espacio.');
    await tx.query('UPDATE members SET email=$1,"updatedAt"=$2 WHERE id=$3', [
      email,
      new Date().toISOString(),
      memberId,
    ]);
    await reinvite(database, tx, fresh, memberId);
    await recordControlAudit(tx, fresh, 'invitation_email_corrected', memberId);
  });
}
