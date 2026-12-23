import { z } from 'zod';
import type { InvitationAccountState } from './invitation-reminders-model';

/**
 * Inviting from the Centro de control (E4), the rules without a database. The contract (daybook-control-v1) names the
 * only role it may invite `requester`: the end user who opens tickets, which Ticket stores as `client`. Agents, admins
 * and owners are never created from here, so the schema accepts that one word and nothing else.
 */
export const CONTROL_INVITE_ROLE = 'requester';
export const CONTROL_INVITE_INTERNAL_ROLE = 'client';

/** The same request id inside this window answers the same thing without sending a second time. */
export const INVITE_REPLAY_MS = 24 * 60 * 60 * 1000;

const text = (max: number, message: string) => z.string().trim().min(1, message).max(max, message);

export const inviteBodySchema = z
  .object({
    requestId: z.string().uuid('El identificador de la solicitud no es válido.'),
    // Not validated here: a wrong address is an answer (`email_invalid`), not an error of the call.
    email: z.string().max(254, 'El correo es demasiado largo.'),
    name: text(160, 'Escribe el nombre de la persona.'),
    companyId: text(80, 'Selecciona una empresa.'),
    role: z.literal(CONTROL_INVITE_ROLE, 'Este rol no se puede invitar desde el Centro de control.'),
    dryRun: z.boolean('dryRun debe ser verdadero o falso.').optional(),
  })
  .strict();
export type InviteBody = z.infer<typeof inviteBodySchema>;

export function normalizeInviteEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

const EMAIL = z.email();
export function isValidInviteEmail(email: string): boolean {
  return email.length <= 254 && EMAIL.safeParse(email).success;
}

export type InviteOutcome =
  | 'invited'
  | 'would_invite'
  | 'already_active'
  | 'already_invited'
  | 'bounced'
  | 'company_not_found'
  | 'email_invalid'
  | 'other_company';

/** The person already in this workspace with that address, as far as the decision needs. */
export type ExistingPerson = {
  id: string;
  role: string;
  customerCompanyId: string | null;
  state: InvitationAccountState;
  expiresAt: string | null;
};

export type InviteDecision =
  | { outcome: 'invite' }
  | { outcome: 'email_invalid' | 'company_not_found' | 'other_company' }
  | { outcome: 'already_active' | 'already_invited' | 'bounced'; person: ExistingPerson };

/**
 * What to do with one request. The order matters for what is revealed: a wrong address and an unknown company are
 * answered before anything about the people of the workspace is read, and a person who belongs to another company is
 * only «other_company» (no id, no state, no company).
 */
export function decideInvite(input: {
  emailValid: boolean;
  companyFound: boolean;
  companyId: string;
  existing: ExistingPerson | null;
}): InviteDecision {
  if (!input.emailValid) return { outcome: 'email_invalid' };
  if (!input.companyFound) return { outcome: 'company_not_found' };
  const person = input.existing;
  if (!person) return { outcome: 'invite' };
  // The team has no company; only a customer of another company (or without one) is «from another company».
  if (person.role === CONTROL_INVITE_INTERNAL_ROLE && person.customerCompanyId !== input.companyId)
    return { outcome: 'other_company' };
  if (person.state === 'active') return { outcome: 'already_active', person };
  if (person.state === 'bounced') return { outcome: 'bounced', person };
  // invited, expired or revoked: it is not written to again (that is /accounts/resend), and a revoked account is not
  // reopened from here; its `state` says which one it is.
  return { outcome: 'already_invited', person };
}

export type InviteReplyInput =
  | { outcome: 'invited'; accountId: string; state: InvitationAccountState; expiresAt: string | null }
  | { outcome: 'would_invite' | 'company_not_found' | 'email_invalid' | 'other_company' }
  | {
      outcome: 'already_active' | 'already_invited' | 'bounced';
      accountId: string;
      state: InvitationAccountState;
      expiresAt: string | null;
    };

export type InviteReply = {
  ok: true;
  outcome: InviteOutcome;
  accountId?: string;
  state?: InvitationAccountState;
  expiresAt?: string;
  dryRun: boolean;
};

/** The answer of the contract: only the fields each outcome may carry, nothing else of the person. */
export function inviteReply(result: InviteReplyInput, dryRun: boolean): InviteReply {
  if (
    result.outcome === 'invited' ||
    result.outcome === 'already_active' ||
    result.outcome === 'already_invited' ||
    result.outcome === 'bounced'
  ) {
    const typed = result as Extract<InviteReplyInput, { accountId: string }>;
    return {
      ok: true,
      outcome: typed.outcome,
      accountId: typed.accountId,
      state: typed.state,
      ...(typed.expiresAt && (typed.state === 'invited' || typed.state === 'expired')
        ? { expiresAt: typed.expiresAt }
        : {}),
      dryRun,
    };
  }
  return { ok: true, outcome: result.outcome, dryRun };
}
