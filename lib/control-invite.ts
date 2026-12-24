import type { PoolClient } from 'pg';
import type { Database } from '../db/database';
import type { AccessContext } from './access';
import { createClientInvitation } from './access-requests';
import { lockControlAccess, recordControlAudit } from './control-access';
import {
  INVITE_REPLAY_MS,
  decideInvite,
  inviteReply,
  isValidInviteEmail,
  normalizeInviteEmail,
  type ExistingPerson,
  type InviteReply,
} from './control-invite-model';
import { invitationAccountState, type InvitationMailRecord } from './invitation-reminders-model';
import { notificationStatements } from './mail';
import { ApiError } from './server';
import { acquireTicketWorkLock } from './work-lock';
import { assertWorkspaceOperational } from './workspaces';

/**
 * Inviting from the Centro de control (E4). Every read and write here is scoped to the ownerId and organizationId of
 * the fixed control account (DAYBOOK_CONTROL_MEMBER_ID), never to anything in the body: the body only names a company,
 * an address and a request id, and each of them is looked up inside that workspace.
 * The invitation is the one the registration form already makes (createClientInvitation: the same member, link and
 * 72-hour expiry) with the same `invitation` email «Invitar» and «Reenviar» queue, so reminders, bounces and the sheet
 * treat it like any other pending invitation.
 */

export type ControlCompany = { id: string; name: string; active: boolean };

/** GET /api/control/companies: the customer companies of this workspace. Ticket has no archived state: all are active. */
export async function listControlCompanies(database: Database, access: AccessContext): Promise<ControlCompany[]> {
  const rows = (
    await database
      .prepare(
        `SELECT id, name FROM "customerCompanies" WHERE "ownerId"=$1 AND "organizationId"=$2 ORDER BY lower(name), id LIMIT 2000`,
      )
      .bind(access.ownerId, access.organizationId)
      .all<{ id: string; name: string }>()
  ).results;
  return rows.map(row => ({ id: row.id, name: row.name, active: true }));
}

type Query = Pick<PoolClient, 'query'>;

async function companyInWorkspace(tx: Query, access: AccessContext, companyId: string): Promise<boolean> {
  return (
    (
      await tx.query('SELECT 1 FROM "customerCompanies" WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3', [
        companyId,
        access.ownerId,
        access.organizationId,
      ])
    ).rowCount! > 0
  );
}

/** The person already in this workspace with that address, with the state the team and the sheet would show. */
async function existingPerson(
  tx: Query,
  access: AccessContext,
  email: string,
  now: Date,
): Promise<ExistingPerson | null> {
  const member = (
    await tx.query<{
      id: string;
      role: string;
      status: string;
      userId: string | null;
      customerCompanyId: string | null;
      expiresAt: string | null;
    }>(
      `SELECT m.id, m.role, m.status, m."userId", m."customerCompanyId", i."expiresAt"
       FROM members m
       LEFT JOIN invitations i ON i."memberId"=m.id AND i."ownerId"=m."ownerId" AND i."acceptedAt" IS NULL
       WHERE m."ownerId"=$1 AND m."organizationId"=$2 AND lower(m.email)=$3
       ORDER BY m."createdAt", m.id LIMIT 1`,
      [access.ownerId, access.organizationId, email],
    )
  ).rows[0];
  if (!member) return null;
  const mails =
    member.status === 'invited'
      ? (
          await tx.query<InvitationMailRecord>(
            `SELECT event, status, "createdAt", "bouncedAt" FROM "mailOutbox"
             WHERE "ownerId"=$1 AND "recipientMemberId"=$2 AND event IN ('invitation','invitation_reminder')`,
            [access.ownerId, member.id],
          )
        ).rows
      : [];
  const state = invitationAccountState(member, member.expiresAt ? { expiresAt: member.expiresAt } : null, mails, now);
  return {
    id: member.id,
    role: member.role,
    customerCompanyId: member.customerCompanyId,
    state,
    expiresAt: state === 'invited' || state === 'expired' ? member.expiresAt : null,
  };
}

/** The audit target of an invitation made by this request; also how a repeated request id is recognised. */
const auditPrefix = (requestId: string) => `control:invitation_created:center:owner:${requestId}:`;

type EarlierInvitation = { accountId: string; expiresAt: string; email: string; companyId: string | null };

async function earlierInvitation(
  tx: Query,
  access: AccessContext,
  requestId: string,
  now: Date,
): Promise<EarlierInvitation | null> {
  const prefix = auditPrefix(requestId);
  const row = (
    await tx.query<{ targetId: string }>(
      `SELECT "targetId" FROM "securityAudit" WHERE "ownerId"=$1 AND action='configuration_changed' AND "createdAt">=$2 AND left("targetId", $3)=$4 ORDER BY "createdAt" DESC LIMIT 1`,
      [access.ownerId, new Date(now.getTime() - INVITE_REPLAY_MS).toISOString(), prefix.length, prefix],
    )
  ).rows[0];
  if (!row) return null;
  const [accountId, expiresAt] = row.targetId.slice(prefix.length).split('|');
  const member = (
    await tx.query<{ email: string; customerCompanyId: string | null }>(
      `SELECT email, "customerCompanyId" FROM members WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3`,
      [accountId, access.ownerId, access.organizationId],
    )
  ).rows[0];
  if (!member || !expiresAt) return null;
  return { accountId, expiresAt, email: member.email.toLowerCase(), companyId: member.customerCompanyId };
}

export type ControlInviteInput = {
  requestId: string;
  email: string;
  name: string;
  companyId: string;
  dryRun?: boolean;
};

/** `queued` is true only for an invitation made by this very call: the route then drains the outbox. */
export type ControlInviteResult = { response: InviteReply; queued: boolean };

async function decide(tx: Query, access: AccessContext, input: ControlInviteInput, email: string, now: Date) {
  const emailValid = isValidInviteEmail(email);
  const companyFound = emailValid && (await companyInWorkspace(tx, access, input.companyId));
  return decideInvite({
    emailValid,
    companyFound,
    companyId: input.companyId,
    existing: companyFound ? await existingPerson(tx, access, email, now) : null,
  });
}

function answer(decision: Awaited<ReturnType<typeof decide>>, dryRun: boolean): InviteReply {
  if ('person' in decision)
    return inviteReply(
      {
        outcome: decision.outcome,
        accountId: decision.person.id,
        state: decision.person.state,
        expiresAt: decision.person.expiresAt,
      },
      dryRun,
    );
  return inviteReply({ outcome: decision.outcome === 'invite' ? 'would_invite' : decision.outcome }, dryRun);
}

/**
 * POST /api/control/accounts/invite. With `dryRun` it only reads and does not use the request id. Otherwise the whole
 * call runs under the workspace's work lock, so two calls with the same request id are one invitation, and the same id
 * within 24 hours answers the same invitation without creating or sending anything again.
 */
export async function inviteFromControl(
  database: Database,
  access: AccessContext,
  input: ControlInviteInput,
  now: Date = new Date(),
): Promise<ControlInviteResult> {
  const email = normalizeInviteEmail(input.email);

  if (input.dryRun)
    return database.transaction(async tx => {
      await tx.query('SET TRANSACTION READ ONLY');
      await assertWorkspaceOperational(access.ownerId, tx);
      return { response: answer(await decide(tx, access, input, email, now), true), queued: false };
    });

  return database.transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = await lockControlAccess(tx, access);
    await assertWorkspaceOperational(fresh.ownerId, tx);

    const earlier = await earlierInvitation(tx, fresh, input.requestId, now);
    if (earlier) {
      if (earlier.email !== email || earlier.companyId !== input.companyId)
        throw new ApiError(409, 'Este identificador de solicitud ya se usó con otros datos.');
      return {
        response: inviteReply(
          { outcome: 'invited', accountId: earlier.accountId, state: 'invited', expiresAt: earlier.expiresAt },
          false,
        ),
        queued: false,
      };
    }

    const decision = await decide(tx, fresh, input, email, now);
    if (decision.outcome !== 'invite') return { response: answer(decision, false), queued: false };

    const invitation = await createClientInvitation(tx, fresh, {
      name: input.name,
      email,
      phone: null,
      companyId: input.companyId,
      invitedBy: fresh.member.id,
      now: now.toISOString(),
      // F1: the Centro de control sends no job title; the administrator sets it in the panel.
      jobTitle: null,
    });
    // The email «Invitar» and «Reenviar» queue. Its key holds the request id, so one request can queue it only once.
    for (const statement of notificationStatements(database, {
      ownerId: fresh.ownerId,
      event: 'invitation',
      eventKey: `control:${input.requestId}`,
      recipientMemberId: invitation.memberId,
      actionUrl: invitation.url,
      expiresAt: invitation.expiresAt,
    }))
      await database.execute(statement, tx);
    await recordControlAudit(
      tx,
      fresh,
      'invitation_created',
      `center:owner:${input.requestId}:${invitation.memberId}|${invitation.expiresAt}`,
    );
    return {
      response: inviteReply(
        { outcome: 'invited', accountId: invitation.memberId, state: 'invited', expiresAt: invitation.expiresAt },
        false,
      ),
      queued: true,
    };
  });
}
