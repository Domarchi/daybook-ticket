import type { InvitationAccountState } from './invitation-reminders-model';

/** What the Centro de control sees of one account: no tokens, links or phone numbers. */
export type ControlAccount = {
  id: string;
  name: string;
  email: string;
  role: string;
  companyName: string | null;
  isTest: boolean;
  state: InvitationAccountState;
  expiresAt: string | null;
  remindersSent: number;
  lastEmailAt: string | null;
  bouncedAt: string | null;
};

export type ResendExclusion =
  'test' | 'bounced' | 'active' | 'revoked' | 'owner' | 'admin' | 'invalid_email' | 'recent';

/** A person who got an invitation this recently is not written to again (a double click, or the team panel). */
export const RECENT_INVITATION_MS = 10 * 60 * 1000;

const EMAIL = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;

/** Who «Reenviar a pendientes» may write to: invited or expired, real, with an address that did not bounce. */
export function resendEligibility(
  account: ControlAccount,
  actorRole: string = 'owner',
  now: Date = new Date(),
): { eligible: true } | { eligible: false; reason: ResendExclusion } {
  if (account.role === 'owner') return { eligible: false, reason: 'owner' };
  // As in the team panel, only the owner manages administrators (checkMemberChange in lib/access.ts).
  if (account.role === 'admin' && actorRole !== 'owner') return { eligible: false, reason: 'admin' };
  if (account.isTest) return { eligible: false, reason: 'test' };
  if (account.state === 'active') return { eligible: false, reason: 'active' };
  if (account.state === 'revoked') return { eligible: false, reason: 'revoked' };
  if (account.state === 'bounced') return { eligible: false, reason: 'bounced' };
  if (!EMAIL.test(account.email)) return { eligible: false, reason: 'invalid_email' };
  if (account.lastEmailAt && now.getTime() - Date.parse(account.lastEmailAt) < RECENT_INVITATION_MS)
    return { eligible: false, reason: 'recent' };
  return { eligible: true };
}

export const RESEND_MAX_PER_CALL = 50;

export type ResendPreview = {
  recipients: { id: string; name: string; email: string; state: InvitationAccountState }[];
  excluded: { id: string; name: string; reason: ResendExclusion }[];
};

/** Splits the requested accounts (all pending ones when `ids` is null, none when it is empty) into recipients and
 * exclusions. */
export function planResend(
  accounts: ControlAccount[],
  ids: string[] | null,
  actorRole: string = 'owner',
  now: Date = new Date(),
): ResendPreview {
  const wanted = ids ? new Set(ids) : null;
  const preview: ResendPreview = { recipients: [], excluded: [] };
  for (const account of accounts) {
    if (wanted && !wanted.has(account.id)) continue;
    if (!wanted && (account.state === 'active' || account.state === 'revoked')) continue;
    const decision = resendEligibility(account, actorRole, now);
    if (decision.eligible)
      preview.recipients.push({ id: account.id, name: account.name, email: account.email, state: account.state });
    else preview.excluded.push({ id: account.id, name: account.name, reason: decision.reason });
  }
  return preview;
}

export type AccountCounts = Record<InvitationAccountState, number> & { total: number; test: number };

export function countAccounts(accounts: ControlAccount[]): AccountCounts {
  const counts: AccountCounts = { total: 0, test: 0, active: 0, invited: 0, expired: 0, bounced: 0, revoked: 0 };
  for (const account of accounts) {
    if (account.isTest) {
      counts.test++;
      continue;
    }
    counts.total++;
    counts[account.state]++;
  }
  return counts;
}
