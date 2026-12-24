/**
 * F1 — the category (userTier), job title and area of a user (migration 0023). Pure rules, shared by the API, the CSV
 * import and the screens. Decisions of the owner (SPEC, questions 3 and 4): only a workspace administrator sets them;
 * the category is «Normal» by default and hidden from the user; the area is a per-workspace catalog and the job title is
 * free text. They apply to user accounts (role 'client') only.
 */
import { z } from 'zod';
import type { UserTier } from './types';

export type { UserTier };
export const USER_TIERS = ['low', 'normal', 'high'] as const satisfies readonly UserTier[];
export const USER_TIER_LABELS: Record<UserTier, string> = { low: 'Baja', normal: 'Normal', high: 'Alta' };
export const DEFAULT_USER_TIER: UserTier = 'normal';
/** The same limit as accessRequests.jobTitle and the database CHECK members_job_title_length. */
export const JOB_TITLE_MAX = 160;
/** The database CHECK member_areas_name_length. */
export const AREA_NAME_MAX = 80;
/** Per workspace, archived areas included: the list a screen loads stays bounded. */
export const MAX_AREAS = 100;

export type MemberAttributes = { userTier: UserTier; jobTitle: string | null; areaId: string | null };
export type MemberAttributesInput = Partial<MemberAttributes>;
export const DEFAULT_MEMBER_ATTRIBUTES: Readonly<MemberAttributes> = Object.freeze({
  userTier: DEFAULT_USER_TIER,
  jobTitle: null,
  areaId: null,
});

export const userTierSchema = z.enum(USER_TIERS, { message: 'Elige la categoría: Baja, Normal o Alta.' });
export const jobTitleSchema = z
  .string()
  .trim()
  .max(JOB_TITLE_MAX, `El cargo admite hasta ${JOB_TITLE_MAX} caracteres.`)
  .nullable()
  .transform(value => value || null);
export const areaIdSchema = z
  .union([z.string().uuid('Selecciona un área válida.'), z.literal('')])
  .nullable()
  .transform(value => value || null);
/** The three optional fields of an invitation or a change (inviteMemberSchema, patchMemberSchema). */
export const memberAttributeFields = {
  userTier: userTierSchema.optional(),
  jobTitle: jobTitleSchema.optional(),
  areaId: areaIdSchema.optional(),
};

/** One space between words, trimmed: «Finanzas  y control » is «Finanzas y control». */
export const areaNameSchema = z
  .string()
  .transform(value => value.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(1, 'Escribe el nombre del área.')
      .max(AREA_NAME_MAX, `El nombre del área admite hasta ${AREA_NAME_MAX} caracteres.`),
  );
export const createAreaSchema = z.object({ name: areaNameSchema }).strict();
/** Rename, archive or restore; there is no delete (a person keeps pointing at an archived area). */
export const patchAreaSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    name: areaNameSchema.optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine(value => value.name !== undefined || value.archived !== undefined, 'No hay cambios para guardar.');

/** The category is the administration's: only an owner or an admin sees it, filters by it and sets it (screens). */
export function canSetUserTier(role: string | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * What «Crear invitación» sends of a user account: the job title and the area (empty is none; the server stores
 * null) and, for the administration only, the category.
 */
export function inviteAttributeBody(form: Pick<FormData, 'get'>, canSetTier: boolean) {
  return {
    jobTitle: String(form.get('jobTitle') ?? ''),
    areaId: String(form.get('areaId') ?? ''),
    ...(canSetTier ? { userTier: form.get('userTier') || 'normal' } : {}),
  };
}

export const STAFF_ATTRIBUTES_PROBLEM =
  'La categoría, el cargo y el área corresponden solo a cuentas de usuario (cliente). Quítalos o cambia el rol.';

/**
 * What a person ends up with after an invitation or a change, given the role they will have.
 * - User account: what is sent replaces what they had; what is not sent stays.
 * - Team account: an explicit value other than the default is refused (a problem, 400 in the route), as the company
 *   permissions and the test mark already are, so nobody believes they set a category on an agent. A person turned
 *   from user into team loses them, like their company; the change is audited.
 */
export function nextMemberAttributes(
  role: string,
  current: MemberAttributes,
  input: MemberAttributesInput,
): { attributes: MemberAttributes; problem: string | null } {
  if (role !== 'client') {
    const explicit =
      (input.userTier !== undefined && input.userTier !== DEFAULT_USER_TIER) ||
      Boolean(input.jobTitle) ||
      Boolean(input.areaId);
    return { attributes: { ...DEFAULT_MEMBER_ATTRIBUTES }, problem: explicit ? STAFF_ATTRIBUTES_PROBLEM : null };
  }
  return {
    attributes: {
      userTier: input.userTier ?? current.userTier,
      jobTitle: input.jobTitle !== undefined ? input.jobTitle : current.jobTitle,
      areaId: input.areaId !== undefined ? input.areaId : current.areaId,
    },
    problem: null,
  };
}

export type AttributeChange = {
  field: keyof MemberAttributes;
  before: string | null;
  after: string | null;
};
/** Each field that changed, with its old and its new value: what an UPDATE writes. Never the audit detail as is. */
export function attributeChanges(before: MemberAttributes, after: MemberAttributes): AttributeChange[] {
  return (['userTier', 'jobTitle', 'areaId'] as const)
    .filter(field => before[field] !== after[field])
    .map(field => ({ field, before: before[field], after: after[field] }));
}

export type AttributeAuditDetail = {
  attributes: {
    userTier?: { before: string | null; after: string | null };
    jobTitle?: { changed: true };
    areaId?: { before: string | null; after: string | null };
  };
};
/**
 * The audit detail (securityAudit."detailJson") of a change of attributes. securityAudit cannot be updated or deleted
 * (trigger security_audit_immutable) and erasing a person clears their job title, which is their own free text: the
 * audit keeps only that it changed, never the text nor a hash (a short text is easy to guess from a hash). The category
 * and the area id identify nobody and stay with their old and new value. Nothing changed: no detail.
 */
export function attributeAuditDetail(changes: AttributeChange[]): AttributeAuditDetail | undefined {
  if (!changes.length) return undefined;
  const attributes: AttributeAuditDetail['attributes'] = {};
  for (const change of changes)
    if (change.field === 'jobTitle') attributes.jobTitle = { changed: true };
    else attributes[change.field] = { before: change.before, after: change.after };
  return { attributes };
}

/**
 * True when a detail carries a job title other than «it changed», under any key or shape (the old list of changes
 * included). The audit writer refuses it, so no new caller can store the text in the immutable table.
 */
export function auditDetailHasJobTitle(detail: unknown): boolean {
  if (Array.isArray(detail)) return detail.some(auditDetailHasJobTitle);
  if (!detail || typeof detail !== 'object') return false;
  const record = detail as Record<string, unknown>;
  if (record.field === 'jobTitle' && ('before' in record || 'after' in record)) return true;
  return Object.entries(record).some(([key, value]) =>
    key === 'jobTitle' ? JSON.stringify(value) !== '{"changed":true}' : auditDetailHasJobTitle(value),
  );
}

/** A stored row (or one written before 0023, without the columns) as attributes. */
export function memberAttributesOf(row: {
  userTier?: string | null;
  jobTitle?: string | null;
  areaId?: string | null;
}): MemberAttributes {
  return {
    userTier: (USER_TIERS as readonly string[]).includes(row.userTier ?? '')
      ? (row.userTier as UserTier)
      : DEFAULT_USER_TIER,
    jobTitle: row.jobTitle ?? null,
    areaId: row.areaId ?? null,
  };
}

/** Lower case, no accents, single spaces: how a CSV category or area is compared with the catalog. */
export function attributeKey(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * The job title an access request carried (accessRequests."jobTitle", written by the form), as the job title of the
 * invited user: trimmed, empty is none, and never over the members limit (old rows have no CHECK of their own).
 */
export function prefilledJobTitle(value: string | null | undefined): string | null {
  return value?.trim().slice(0, JOB_TITLE_MAX).trim() || null;
}

/** A CSV category: Baja/Normal/Alta (any case or accent) or the internal low/normal/high. */
export function tierFromText(value: string): UserTier | null {
  const key = attributeKey(value);
  const found = USER_TIERS.find(tier => tier === key || attributeKey(USER_TIER_LABELS[tier]) === key);
  return found ?? null;
}
