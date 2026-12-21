import type { Database } from '../db/database';
import { DEFAULT_SETTINGS, type Settings } from './types';
import { prepareInvitation } from './invitations';
import { notificationStatements } from './mail';
import { acquireTicketWorkLock } from './work-lock';
import {
  invitationAccountState,
  invitationReminderDecision,
  remindersSent,
  withinSendingHours,
  type InvitationAccountState,
  type InvitationMailRecord,
} from './invitation-reminders-model';

/** At most this many reminders per workspace and tick: a forgotten list never floods the mail quota at once. */
export const MAX_REMINDERS_PER_TICK = 10;

type MailRow = InvitationMailRecord & { recipientMemberId: string };

async function readSettings(database: Database, ownerId: string): Promise<Settings> {
  const row = await database
    .prepare('SELECT data FROM settings WHERE "ownerId"=$1')
    .bind(ownerId)
    .first<{ data: string }>();
  return { ...structuredClone(DEFAULT_SETTINGS), ...(row ? JSON.parse(row.data) : {}) };
}

export async function invitationMails(database: Database, ownerId: string, memberIds: string[]) {
  const byMember = new Map<string, InvitationMailRecord[]>();
  if (!memberIds.length) return byMember;
  const rows = (
    await database
      .prepare(
        `SELECT "recipientMemberId", event, status, "createdAt", "bouncedAt" FROM "mailOutbox"
        WHERE "ownerId"=$1 AND event IN ('invitation','invitation_reminder') AND "recipientMemberId" IN (SELECT jsonb_array_elements_text($2::jsonb))`,
      )
      .bind(ownerId, JSON.stringify(memberIds))
      .all<MailRow>()
  ).results;
  for (const { recipientMemberId, ...mail } of rows)
    byMember.set(recipientMemberId, [...(byMember.get(recipientMemberId) || []), mail]);
  return byMember;
}

/**
 * Runs inside the notification tick, under its lease. For every invited, non-test person whose link expired, it
 * renews the link and queues an `invitation_reminder` email, spaced by REMINDER_GAPS_MS and capped at three. A
 * bounced address is never retried. Returns how many reminders were queued; the tick drains the outbox afterwards.
 */
export async function enqueueInvitationReminders(database: Database, ownerId: string, now: Date): Promise<number> {
  if (!(await readSettings(database, ownerId)).invitationReminders || !withinSendingHours(now)) return 0;
  const candidates = (
    await database
      .prepare(
        `SELECT m.id, m.email, m.status, m."userId", COALESCE(m."isTest", false) AS "isTest",
          i."expiresAt", i."createdAt" AS "invitedAt", i."acceptedAt"
        FROM members m JOIN invitations i ON i."memberId"=m.id AND i."ownerId"=m."ownerId"
        WHERE m."ownerId"=$1 AND m.status='invited' AND m."userId" IS NULL AND i."acceptedAt" IS NULL AND i."expiresAt"<=$2
        ORDER BY i."expiresAt" LIMIT 200`,
      )
      .bind(ownerId, now.toISOString())
      .all<{
        id: string;
        email: string;
        status: string;
        userId: string | null;
        isTest: boolean;
        expiresAt: string;
        invitedAt: string;
        acceptedAt: string | null;
      }>()
  ).results;
  const mails = await invitationMails(
    database,
    ownerId,
    candidates.map(candidate => candidate.id),
  );
  let queued = 0;
  for (const candidate of candidates) {
    if (queued >= MAX_REMINDERS_PER_TICK) break;
    const decision = invitationReminderDecision(
      {
        status: candidate.status,
        userId: candidate.userId,
        isTest: candidate.isTest,
        email: candidate.email,
        invitation: {
          expiresAt: candidate.expiresAt,
          createdAt: candidate.invitedAt,
          acceptedAt: candidate.acceptedAt,
        },
        mails: mails.get(candidate.id) || [],
      },
      now,
    );
    if (!decision.send) continue;
    const sent = await database.transaction(async tx => {
      await acquireTicketWorkLock(tx, ownerId);
      // Re-read under the lock: an admin may have renewed, revoked or the person activated meanwhile.
      const fresh = (
        await tx.query<{ status: string; userId: string | null; expiresAt: string | null; reminders: number }>(
          `SELECT m.status, m."userId", i."expiresAt",
            (SELECT COUNT(*)::integer FROM "mailOutbox" o WHERE o."ownerId"=m."ownerId" AND o."recipientMemberId"=m.id
              AND o.event='invitation_reminder' AND o.status<>'cancelled') AS reminders
          FROM members m LEFT JOIN invitations i ON i."memberId"=m.id AND i."ownerId"=m."ownerId" AND i."acceptedAt" IS NULL
          WHERE m.id=$1 AND m."ownerId"=$2 FOR UPDATE OF m`,
          [candidate.id, ownerId],
        )
      ).rows[0];
      if (
        !fresh ||
        fresh.status !== 'invited' ||
        fresh.userId ||
        !fresh.expiresAt ||
        Date.parse(fresh.expiresAt) > now.getTime() ||
        fresh.reminders !== decision.sequence - 1
      )
        return false;
      const invitation = await prepareInvitation(database, ownerId, candidate.id);
      await database.execute(invitation.statement, tx);
      for (const statement of notificationStatements(database, {
        ownerId,
        event: 'invitation_reminder',
        // The count re-read under the work lock keeps one reminder per sequence; the key stays unique per send.
        eventKey: `sequence-${decision.sequence}:${crypto.randomUUID()}`,
        recipientMemberId: candidate.id,
        actionUrl: invitation.url,
        expiresAt: invitation.expiresAt,
      }))
        await database.execute(statement, tx);
      return true;
    });
    if (sent) queued++;
  }
  return queued;
}

export type InvitationAccount = {
  email: string;
  name: string;
  state: InvitationAccountState;
  /** Current link expiry while the invitation is pending; null once active or without a link. */
  expiresAt: string | null;
  remindersSent: number;
  lastEmailAt: string | null;
  bouncedAt: string | null;
};

/** Every account of the workspace with what the sheet needs: no tokens, links or personal data beyond name/email. */
export async function listInvitationAccounts(
  database: Database,
  ownerId: string,
  organizationId: string,
  now: Date = new Date(),
): Promise<InvitationAccount[]> {
  const members = (
    await database
      .prepare(
        `SELECT m.id, m.email, m.name, m.status, m."userId", i."expiresAt"
        FROM members m LEFT JOIN invitations i ON i."memberId"=m.id AND i."ownerId"=m."ownerId" AND i."acceptedAt" IS NULL
        WHERE m."ownerId"=$1 AND m."organizationId"=$2 AND COALESCE(m."isTest", false)=false
        ORDER BY lower(m.email) LIMIT 2000`,
      )
      .bind(ownerId, organizationId)
      .all<{
        id: string;
        email: string;
        name: string;
        status: string;
        userId: string | null;
        expiresAt: string | null;
      }>()
  ).results;
  const mails = await invitationMails(
    database,
    ownerId,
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
      email: member.email,
      name: member.name,
      state,
      expiresAt: state === 'invited' || state === 'expired' ? member.expiresAt : null,
      remindersSent: remindersSent(records),
      lastEmailAt: sorted[0]?.createdAt ?? null,
      bouncedAt: sorted[0]?.bouncedAt ?? null,
    };
  });
}
