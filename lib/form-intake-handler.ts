import { bearerIntakeKey, hashIntakeKey } from './access-request-keys';
import {
  INTAKE_MAX_BYTES,
  intakeBodySchema,
  invitationExpiryText,
  type IntakeSubmission,
} from './access-request-model';
import type { FormIntake, IntakeResult, PulledInvitation } from './access-requests';
import type { InvitationAccount } from './invitation-reminders';
import { buildInvitationEmail, DAYBOOK_MARK_CID, DAYBOOK_MARK_PNG_BASE64 } from './invitation-email';

export interface FormIntakeDependencies {
  findIntake: (keyHash: string) => Promise<FormIntake | null>;
  /** Counts one answer for the workspace; throws an ApiError(429) beyond the limit. */
  rateLimit: (intake: FormIntake) => Promise<void>;
  receive: (intake: FormIntake, submission: IntakeSubmission) => Promise<IntakeResult>;
  pull: (intake: FormIntake, max: number) => Promise<{ invitations: PulledInvitation[]; remaining: number }>;
  accounts: (intake: FormIntake) => Promise<InvitationAccount[]>;
  siteUrl: string | undefined;
}

const HEADERS = { 'cache-control': 'private, no-store' };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });

class BodyError extends Error {}
async function readCappedJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new BodyError('missing');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > INTAKE_MAX_BYTES) {
        await reader.cancel();
        throw new BodyError('too_large');
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BodyError('invalid');
  }
}

/**
 * POST /api/access-requests/intake, called by the Google Form script (integrations/google-form/registro-daybook.gs).
 * The workspace comes only from the key; no session, cookie or Origin is involved. Answers:
 * 401 bad key · 400 bad body · 413 too large · 503 registration off · 429 too many · 200 with what happened.
 * Bodies: `{ping: true}` checks the key; an answer is stored for the administrator; `{pull: true, max}` hands back
 * the approved answers with their new invitation links, for the script to write to each person; `{accounts: true}`
 * returns each account's state (no links) for the «Cuentas Daybook» sheet, also while registration is off.
 */
export function createFormIntakeHandler(dependencies: FormIntakeDependencies) {
  return async (request: Request): Promise<Response> => {
    const key = bearerIntakeKey(request.headers.get('authorization'));
    if (!key) return reply({ error: 'Clave del formulario no válida.' }, 401);
    let body: unknown;
    try {
      body = await readCappedJson(request);
    } catch (error) {
      if (error instanceof BodyError && error.message === 'too_large')
        return reply({ error: 'La respuesta es demasiado grande.' }, 413);
      return reply({ error: 'La respuesta no tiene el formato esperado.' }, 400);
    }
    const parsed = intakeBodySchema.safeParse(body);
    const intake = await dependencies.findIntake(hashIntakeKey(key));
    if (!intake) return reply({ error: 'Clave del formulario no válida.' }, 401);
    if (!parsed.success)
      return reply({ error: parsed.error.issues[0]?.message || 'La respuesta no tiene el formato esperado.' }, 400);
    if ('ping' in parsed.data) return reply({ status: 'ok', mode: intake.mode });
    if ('accounts' in parsed.data) {
      await dependencies.rateLimit(intake);
      const accounts = await dependencies.accounts(intake);
      return reply({
        accounts: accounts.map(account => ({
          ...account,
          expiresAtText: account.expiresAt ? invitationExpiryText(account.expiresAt) : null,
        })),
      });
    }
    if (intake.mode !== 'on') return reply({ status: 'paused', mode: intake.mode }, 503);
    await dependencies.rateLimit(intake);
    if ('pull' in parsed.data) {
      const pulled = await dependencies.pull(intake, parsed.data.max);
      const invitations = pulled.invitations.map(item => {
        // The finished email travels with the link, so every Daybook invitation looks the
        // same whether the app or the form's script sends it (lib/invitation-email.ts).
        const mail = buildInvitationEmail({
          product: 'ticket',
          name: item.name,
          email: item.email,
          url: item.url,
          expiresAt: item.expiresAt,
          siteUrl: dependencies.siteUrl || new URL(item.url).origin,
        });
        return {
          responseId: item.responseId,
          name: item.name,
          email: item.email,
          inviteUrl: item.url,
          expiresAtText: invitationExpiryText(item.expiresAt),
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
        };
      });
      return reply({
        invitations,
        // Sent once per batch; the script attaches it under this Content-ID.
        mark: invitations.length ? { cid: DAYBOOK_MARK_CID, pngBase64: DAYBOOK_MARK_PNG_BASE64 } : null,
        remaining: pulled.remaining,
        siteUrl: dependencies.siteUrl ?? null,
      });
    }
    const result = await dependencies.receive(intake, parsed.data);
    return reply({ status: result.status, mode: intake.mode, duplicate: result.duplicate });
  };
}
