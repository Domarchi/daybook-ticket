/**
 * When an invited person who has not activated gets a fresh link and a reminder email.
 * Pure: the hourly job reads the rows, this decides, the job writes.
 */

const DAY = 24 * 60 * 60 * 1000;
/** Minimum time since the previous invitation or reminder email, per reminder already sent. With 72 h links the
 * reminders land around day 3, 7 and 14 after the invitation. */
export const REMINDER_GAPS_MS = [3 * DAY, 4 * DAY, 7 * DAY] as const;
export const MAX_INVITATION_REMINDERS = REMINDER_GAPS_MS.length;
/** Working hours in Chile: no reminder lands at night or on a weekend. */
const SEND_FROM_HOUR = 9;
const SEND_UNTIL_HOUR = 19;
const TIME_ZONE = 'America/Santiago';

export type InvitationMailRecord = {
  event: 'invitation' | 'invitation_reminder';
  status: string;
  createdAt: string;
  bouncedAt: string | null;
};

export type ReminderCandidate = {
  status: string;
  userId: string | null;
  isTest: boolean;
  email: string;
  /** The current invitation row; null when no link was ever made. */
  invitation: { expiresAt: string; createdAt: string; acceptedAt: string | null } | null;
  mails: InvitationMailRecord[];
};

export type ReminderDecision =
  | { send: true; sequence: number }
  | {
      send: false;
      reason:
        'not_invited' | 'test' | 'no_link' | 'link_valid' | 'bounced' | 'exhausted' | 'too_soon' | 'invalid_email';
    };

export type InvitationAccountState = 'active' | 'invited' | 'expired' | 'bounced' | 'revoked';

function newestFirst(mails: InvitationMailRecord[]) {
  return [...mails].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The newest invitation email bounced: another one to the same address would bounce too. */
export function latestInvitationBounced(mails: InvitationMailRecord[]): boolean {
  const latest = newestFirst(mails.filter(mail => mail.status !== 'cancelled'))[0];
  return Boolean(latest?.bouncedAt);
}

export function remindersSent(mails: InvitationMailRecord[]): number {
  return mails.filter(mail => mail.event === 'invitation_reminder' && mail.status !== 'cancelled').length;
}

export function withinSendingHours(now: Date): boolean {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'short', hour: 'numeric', hourCycle: 'h23' })
      .formatToParts(now)
      .map(part => [part.type, part.value]),
  );
  const hour = Number(parts.hour);
  return !['Sat', 'Sun'].includes(parts.weekday) && hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

export function invitationReminderDecision(candidate: ReminderCandidate, now: Date): ReminderDecision {
  if (candidate.status !== 'invited' || candidate.userId) return { send: false, reason: 'not_invited' };
  if (candidate.isTest) return { send: false, reason: 'test' };
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(candidate.email)) return { send: false, reason: 'invalid_email' };
  const invitation = candidate.invitation;
  if (!invitation || invitation.acceptedAt) return { send: false, reason: 'no_link' };
  if (Date.parse(invitation.expiresAt) > now.getTime()) return { send: false, reason: 'link_valid' };
  if (latestInvitationBounced(candidate.mails)) return { send: false, reason: 'bounced' };
  const sent = remindersSent(candidate.mails);
  if (sent >= MAX_INVITATION_REMINDERS) return { send: false, reason: 'exhausted' };
  const lastMail = newestFirst(candidate.mails.filter(mail => mail.status !== 'cancelled'))[0];
  const since = Math.max(Date.parse(lastMail?.createdAt || ''), Date.parse(invitation.createdAt)) || 0;
  if (now.getTime() - since < REMINDER_GAPS_MS[sent]) return { send: false, reason: 'too_soon' };
  return { send: true, sequence: sent + 1 };
}

/** What the sheet and the team see for one account. */
export function invitationAccountState(
  member: { status: string; userId: string | null },
  invitation: { expiresAt: string } | null,
  mails: InvitationMailRecord[],
  now: Date,
): InvitationAccountState {
  if (member.status === 'revoked') return 'revoked';
  if (member.status === 'active' || member.userId) return 'active';
  if (latestInvitationBounced(mails)) return 'bounced';
  if (!invitation || Date.parse(invitation.expiresAt) <= now.getTime()) return 'expired';
  return 'invited';
}
