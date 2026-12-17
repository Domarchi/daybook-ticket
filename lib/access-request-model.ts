import { invitationExpiryText } from './invitation-email';
import { z } from 'zod';
import { looseKey } from './member-import-model';

/**
 * Registration by form (migration 0020). A Google Form posts each answer to /api/access-requests/intake with the
 * workspace's form key. Daybook keeps it in "accessRequests" and nothing more: an administrator decides who uses
 * Daybook Ticket (not everyone does; some only use Parte Diario). An approved answer with an email is picked up by the
 * form script, which then gets the invitation link and writes to the person from the administrator's Gmail. Without an
 * email, the administrator types one, invites at once and sends the link by WhatsApp. Invitations carry no equipment:
 * the person registers it on first sign-in («Confirma tu equipo»). Pure rules only; the database side is
 * lib/access-requests.ts.
 */

export const INTAKE_MODES = ['off', 'on'] as const;
export type IntakeMode = (typeof INTAKE_MODES)[number];
export const INTAKE_MODE_LABELS: Record<IntakeMode, string> = { off: 'Apagado', on: 'Recibiendo respuestas' };

export const ACCESS_REQUEST_STATUSES = ['pending', 'approved', 'invited', 'not_ticket', 'already_member'] as const;
export type AccessRequestStatus = (typeof ACCESS_REQUEST_STATUSES)[number];
export const ACCESS_REQUEST_LABELS: Record<AccessRequestStatus, string> = {
  pending: 'Por decidir',
  approved: 'Aprobada: se enviará el correo',
  invited: 'Invitada',
  not_ticket: 'No usa Ticket',
  already_member: 'Ya tenía cuenta',
};
/** What an administrator can still send to Ticket (a «No usa Ticket» can be changed). */
export const DECIDABLE_STATUSES: readonly AccessRequestStatus[] = ['pending', 'not_ticket'];

/** Invitations handed to the form script in one call; Gmail also caps what a personal account sends per day. */
export const PULL_MAX = 25;
/** Largest body the intake accepts: one answer is well under 2 KB. */
export const INTAKE_MAX_BYTES = 8_192;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'El texto es demasiado largo.')
    .nullish()
    .transform(value => value || null);

/** One form answer. RUT and birth date are never sent: `.strict()` refuses any field not listed here. */
export const intakeSubmissionSchema = z
  .object({
    source: z.literal('google_form'),
    responseId: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_-]+$/, 'Identificador de respuesta no válido.'),
    submittedAt: z.string().datetime({ offset: true }).nullish(),
    name: z.string().trim().min(1, 'Falta el nombre.').max(160, 'El nombre es demasiado largo.'),
    email: z
      .string()
      .trim()
      .max(254)
      .nullish()
      .transform(value => value || null)
      .refine(value => value === null || z.string().email().safeParse(value).success, 'Correo no válido.')
      .transform(value => value?.toLowerCase() ?? null),
    phone: optionalText(40),
    jobTitle: optionalText(160),
    workType: optionalText(80),
    company: optionalText(160),
  })
  .strict();
export const intakePingSchema = z.object({ ping: z.literal(true) }).strict();
/** The form script asks for approved answers to write to; `max` is what its Gmail can still send today. */
export const intakePullSchema = z
  .object({ pull: z.literal(true), max: z.number().int().min(1).max(PULL_MAX) })
  .strict();
/** The sheet script asks for every account's state to keep «Cuentas Daybook» up to date (read only). */
export const intakeAccountsSchema = z.object({ accounts: z.literal(true) }).strict();
export const intakeBodySchema = z.union([
  intakePingSchema,
  intakePullSchema,
  intakeAccountsSchema,
  intakeSubmissionSchema,
]);
export type IntakeSubmission = z.infer<typeof intakeSubmissionSchema>;

/** «Oficina» or «Terreno: capataz o personal de obra» as asked in the form; anything else is kept as unknown. */
export function normalizeWorkType(value: string | null): 'office' | 'field' | null {
  const key = looseKey(value ?? '');
  if (key.startsWith('oficina')) return 'office';
  if (key.startsWith('terreno')) return 'field';
  return null;
}
export const WORK_TYPE_LABELS = { office: 'Oficina', field: 'Terreno' } as const;

/** Chilean mobile numbers as «+56 9 1234 5678»; anything else is kept as typed (already validated by the form). */
export function normalizePhone(value: string | null): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  const local = digits.startsWith('56') && digits.length === 11 ? digits.slice(2) : digits;
  if (/^9\d{8}$/.test(local)) return `+56 9 ${local.slice(1, 5)} ${local.slice(5)}`;
  return value.replace(/\s+/g, ' ').trim().slice(0, 40) || null;
}

/** The company a form answer names, matched like the CSV import (accents, case, dots and spaces ignored). */
export function matchCompany<T extends { id: string; name: string }>(
  companies: readonly T[],
  name: string | null,
): T | null {
  if (!name) return null;
  const key = looseKey(name);
  return key ? (companies.find(company => looseKey(company.name) === key) ?? null) : null;
}

/** What happens to a new answer: it waits for the administrator, unless that email already has an account. */
export function decideIntake(input: { existingMember: boolean }): AccessRequestStatus {
  return input.existingMember ? 'already_member' : 'pending';
}

/** Problem that keeps an answer from going to Ticket, or null when it can be approved. */
export function approvalProblem(input: { email: string | null; companyId: string | null }): string | null {
  if (!input.companyId) return 'Elige la empresa de la persona.';
  if (!input.email) return 'Escribe el correo de la persona para crear su invitación.';
  return null;
}

/** «5 de diciembre de 2026 a las 18:30», Chile time, 24 h. */
export { invitationExpiryText };

/** Text the administrator copies into WhatsApp for someone who left no Gmail. */
export function invitationMessage(input: { name: string; url: string; expiresAt: string; siteUrl: string }): string {
  const first = input.name.trim().split(/\s+/)[0] || input.name;
  return [
    `Hola ${first}:`,
    '',
    'Este es tu enlace personal para activar tu cuenta en Daybook:',
    input.url,
    '',
    `Vence el ${invitationExpiryText(input.expiresAt)}. No lo reenvíes: quien lo abra puede crear tu cuenta.`,
    '',
    'Abre el enlace, elige una contraseña y registra tu equipo. Para pedir ayuda, toca «Nuevo ticket».',
    `Después entra siempre por ${input.siteUrl}`,
  ].join('\n');
}
