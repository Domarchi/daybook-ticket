import { organizationSubmissionSchema } from './work-organization-model';
import { collaborationMessageFields } from './collaboration-model';
import { inviteEquipmentSchema } from './client-equipment-model';
import { memberAttributeFields } from './member-attributes-model';
import { REQUIREMENTS } from './ticket-category-model';
import { getDatabase } from '../db';
import type { Database } from '../db/database';
import { z } from 'zod';
import { getDaybookUser } from './daybook-auth';
import { normalizeBrand } from './brand-theme';
import { LOGO_MAX_BASE64 } from './brand-logo';
import { DEFAULT_SETTINGS, type Settings, type Ticket, type Article, type MemberRole } from './types';
import { ticketAccessSql, type AccessContext } from './access';
import { mutationOriginAllowed } from './request-origin';
import { describeError, logEvent, newRequestId } from './log';
import type { WritableTicketStatus } from './ticket-status';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public redirectTo?: string,
  ) {
    super(message);
  }
}
export const shortText = z
  .string()
  .trim()
  .min(1, 'Completa los campos obligatorios.')
  .max(160, 'El texto es demasiado largo.');
export const messageBody = z
  .string()
  .trim()
  .min(1, 'Escribe un mensaje.')
  .max(20000, 'El mensaje no puede superar 20.000 caracteres.');
// "pending" (En espera) was retired: a tab opened before the change may still send it, and it now means open.
export const ticketStatus = z
  .enum(['open', 'pending', 'resolved', 'closed'])
  .transform((status): WritableTicketStatus => (status === 'pending' ? 'open' : status));
export const ticketPriority = z.enum(['low', 'normal', 'high', 'urgent']);
export const emailAddress = z
  .string()
  .trim()
  .email('Introduce un correo válido.')
  .max(254)
  .transform(v => v.toLowerCase());
const memberId = z
  .union([z.string().uuid('Selecciona una cuenta válida.'), z.literal('')])
  .nullable()
  .transform(v => v || null);
const REQUIREMENT_IDS = REQUIREMENTS.map(item => item.id) as [string, ...string[]];
export const createTicketSchema = z
  .object({
    ...organizationSubmissionSchema.shape,
    operationId: z.string().uuid(),
    draftId: z.string().uuid().optional(),
    attachmentIds: z.array(z.string().uuid()).max(5).default([]),
    subject: shortText,
    requesterName: shortText.optional(),
    requesterEmail: emailAddress.optional(),
    requesterMemberId: memberId.optional(),
    department: shortText,
    assignee: z.string().trim().max(160).default(''),
    assigneeMemberId: memberId.optional(),
    /**
     * F2: optional on purpose. Omitted («Según el solicitante») the server derives it from the requester's category; a
     * client's value is always ignored (lib/ticket-priority.ts creationPriority).
     */
    priority: ticketPriority.optional(),
    body: messageBody,
    bodyFormat: z.enum(['plain', 'markdown']).optional(),
    /** The requester's equipment the ticket is about (F6-A2b). */
    assetId: z.string().uuid().optional(),
    /** A requirement asked for on purpose (F6-B3): classified as such and followed from "Solicitado". */
    requirement: z.enum(REQUIREMENT_IDS).optional(),
  })
  .strict();
export const patchTicketSchema = z
  .object({
    isTest: z.boolean().optional(),
    expectedVersion: z.number().int().nonnegative().optional(),
    customerCompanyId: memberId.optional(),
    subject: shortText.optional(),
    department: shortText.optional(),
    assignee: z.string().trim().max(160).optional(),
    assigneeMemberId: memberId.optional(),
    requesterMemberId: memberId.optional(),
    priority: ticketPriority.optional(),
    status: ticketStatus.optional(),
    category: z
      .object({
        faultGroup: z.string().max(40).nullable(),
        faultElement: z.string().max(40).nullable(),
        requirement: z.string().max(40).nullable(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(v => Object.keys(v).length > 0, 'No hay cambios para guardar.');
export const messageSchema = z
  .object({
    ...collaborationMessageFields,
    operationId: z.string().uuid(),
    draftId: z.string().uuid().optional(),
    attachmentIds: z.array(z.string().uuid()).max(5).default([]),
    body: messageBody,
    bodyFormat: z.enum(['plain', 'markdown']).optional(),
    kind: z.enum(['reply', 'note']),
  })
  .strict();
export const inviteMemberSchema = z
  .object({
    isTest: z.boolean().optional(),
    name: shortText,
    email: emailAddress,
    role: z.enum(['admin', 'agent', 'client']),
    customerCompanyId: memberId.optional(),
    companyAccess: z.enum(['own', 'manager']).optional(),
    /** Required for clients (F6-A): their equipment by its inventory ID. */
    equipment: inviteEquipmentSchema.optional(),
    /** Required for clients (launch): their mobile, checked by `contactPhoneProblem` so the message names the rule. */
    phone: z.string().max(40).optional(),
    /** F1: category, job title and area; user accounts only (lib/member-attributes-model.ts nextMemberAttributes). */
    ...memberAttributeFields,
  })
  .strict();
export const patchMemberSchema = z
  .object({
    isTest: z.boolean().optional(),
    role: z.enum(['admin', 'agent', 'client']).optional(),
    status: z.enum(['invited', 'active', 'revoked']).optional(),
    customerCompanyId: memberId.optional(),
    companyAccess: z.enum(['own', 'manager']).optional(),
    ...memberAttributeFields,
  })
  .strict()
  .refine(v => Object.keys(v).length > 0, 'No hay cambios para guardar.');
export const articleSchema = z
  .object({
    title: shortText,
    category: shortText,
    body: messageBody,
    published: z.boolean().default(false),
  })
  .strict();
// Zod 4 applies defaults inside optional fields; a PATCH must preserve omitted values.
export const patchArticleSchema = articleSchema
  .partial()
  .extend({ published: z.boolean().optional() })
  .refine(v => Object.keys(v).length > 0, 'No hay cambios para guardar.');
const names = z
  .array(shortText)
  .min(1, 'Agrega al menos una opción.')
  .max(50)
  .refine(v => new Set(v.map(n => n.toLowerCase())).size === v.length, 'Hay nombres duplicados.');
const hours = z.number().finite().min(1).max(8760);
/** Marca por empresa: six hex digits or nothing. The colour never reaches CSS as typed; lib/brand-theme.ts derives every value. */
export const brandSettingsSchema = z
  .object({
    color: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Escribe el color con seis dígitos, por ejemplo #1d4ed8.')
      .transform(value => value.toLowerCase())
      .nullable(),
    // Optional so a form that only knows the colour keeps the look already stored (the route merges them).
    style: z.enum(['daybook', 'corporate']).optional(),
    bar: z.enum(['neutral', 'brand']).optional(),
    credit: z.boolean().optional(),
    showName: z.boolean().optional(),
    login: z.boolean().optional(),
    // A new logo (the PNG the browser prepared, as base64) or null to remove it; absent keeps the one stored.
    // The route checks the picture (lib/brand-logo.ts); what the brand keeps of it is never taken from the client.
    logoUpload: z.string().max(LOGO_MAX_BASE64).nullable().optional(),
  })
  .strict();
export const settingsSchema = z
  .object({
    brandName: shortText,
    tagline: z.string().trim().max(200),
    agents: names,
    notificationMemberIds: z
      .array(z.string().uuid('Selecciona una cuenta válida del equipo.'))
      .max(20, 'Puedes elegir hasta 20 responsables.')
      .transform(ids => [...new Set(ids)]),
    departments: names,
    slaHours: z.object({ urgent: hours, high: hours, normal: hours, low: hours }).strict(),
    invitationReminders: z.boolean(),
    brand: brandSettingsSchema,
  })
  .strict()
  .partial()
  .refine(v => Object.keys(v).length > 0, 'No hay cambios para guardar.');

export function db(): Database {
  if (!process.env.DATABASE_URL)
    throw new ApiError(503, 'El almacenamiento no está disponible. Intenta de nuevo en unos minutos.');
  return getDatabase();
}
/** A stale pilot tab must use explicit domain APIs. The Referer never selects
 * a workspace; personal preferences and account/auth routes keep global identity. */
export function enforceExplicitWorkspaceApi(request: Request) {
  const path = new URL(request.url).pathname,
    referer = request.headers.get('referer');
  if (
    !/^\/api\//.test(path) ||
    path === '/api/preferences' ||
    /^\/api\/(?:workspaces|operator|auth|account)(?:\/|$)/.test(path) ||
    !referer
  )
    return;
  try {
    if (/^\/w\//.test(new URL(referer).pathname))
      throw new ApiError(409, 'Esta pestaña debe usar la ruta explícita de su espacio. Actualiza Daybook Ticket.');
  } catch (error) {
    if (error instanceof ApiError) throw error;
  }
}
export async function auth(request?: Request) {
  if (request) enforceExplicitWorkspaceApi(request);
  if (request && request.method !== 'GET') {
    const siteUrl = process.env.DAYBOOK_SITE_URL;
    if (!siteUrl) throw new ApiError(503, 'El acceso de Daybook Ticket aún no está configurado.');
    // Next.js may reconstruct request.url from an internal proxy address.
    // Only the configured public origin is trusted for browser mutations.
    if (!mutationOriginAllowed(request.headers, new URL(siteUrl).origin))
      throw new ApiError(403, 'La solicitud debe realizarse desde Daybook Ticket.');
  }
  const user = await getDaybookUser(request);
  if (!user) throw new ApiError(401, 'Inicia sesión para continuar.');
  return user;
}
/** `maxChars` (bytes announced and characters read) is raised only for the routes that need it (the CSV import). */
export async function parseBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
  maxChars = 100000,
): Promise<z.output<T>> {
  if (!request.headers.get('content-type')?.includes('application/json'))
    throw new ApiError(415, 'Envía los datos en formato JSON.');
  if (Number(request.headers.get('content-length') || 0) > maxChars)
    throw new ApiError(413, 'La solicitud es demasiado grande.');
  const text = await request.text();
  if (text.length > maxChars) throw new ApiError(413, 'La solicitud es demasiado grande.');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'Los datos enviados no son válidos.');
  }
  return schema.parse(data);
}
export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}
/** A write refused by the unique serial index of migration 0017. */
export function isSerialConflict(error: unknown): boolean {
  const failure = error as { code?: string; constraint?: string } | null;
  return failure?.code === '23505' && failure.constraint === 'customer_assets_owner_serial';
}
export async function handle(fn: () => Promise<Response>) {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ApiError)
      return json(
        { error: error.message, ...(error.redirectTo ? { redirectTo: error.redirectTo } : {}) },
        error.status,
      );
    if (error instanceof z.ZodError)
      return json({ error: error.issues[0]?.message || 'Revisa los datos enviados.' }, 400);
    if ((error as { message?: string })?.message === 'workspace_quota_exceeded')
      return json(
        { error: 'Este espacio alcanzó un límite del piloto. El administrador debe revisar su consumo.' },
        409,
      );
    if ((error as { message?: string })?.message === 'workspace_paused')
      return json({ error: 'Este espacio está en pausa. Sus datos se conservan.' }, 423);
    // Migration 0017: the database itself refuses a repeated serial number. Every write checks first under the work
    // lock (lib/client-equipment.ts), so this only answers a write that raced past it; it names no other equipment.
    if (isSerialConflict(error))
      return json({ error: 'Esa serie ya está registrada en otro equipo. Revisa el número e intenta de nuevo.' }, 409);
    const requestId = newRequestId();
    logEvent('error', 'api_failure', { requestId, ...describeError(error) });
    const response = json({ error: 'No se pudieron guardar o consultar los datos. Intenta de nuevo.', requestId }, 500);
    response.headers.set('X-Request-Id', requestId);
    return response;
  }
}
const RETIRED_TAGLINES = new Set([
  'Un servicio Daybook. Cada conversación, una solución.',
  'Cada conversación, una solución.',
]);
export async function getSettings(ownerId: string): Promise<Settings> {
  const row = await db()
    .prepare('SELECT data FROM settings WHERE "ownerId" = $1')
    .bind(ownerId)
    .first<{ data: string }>();
  if (!row) return structuredClone(DEFAULT_SETTINGS);
  const settings: Settings = { ...structuredClone(DEFAULT_SETTINGS), ...JSON.parse(row.data) };
  // Rows saved before the corporate look only hold the colour.
  settings.brand = normalizeBrand(settings.brand);
  // The old default slogans are dropped on read (no write): a phrase someone typed stays.
  if (RETIRED_TAGLINES.has(settings.tagline)) settings.tagline = '';
  // Upgrade the former product names without overwriting a customized brand.
  if (['VEXOR', 'NexoDesk'].includes(settings.brandName)) {
    const updated: Settings = {
      ...settings,
      brandName: DEFAULT_SETTINGS.brandName,
      tagline: settings.tagline === 'Cada conversación, una solución.' ? DEFAULT_SETTINGS.tagline : settings.tagline,
    };
    // Compare the stored value so a concurrent configuration edit is preserved.
    const result = await db()
      .prepare('UPDATE settings SET data = $1 WHERE "ownerId" = $2 AND data = $3')
      .bind(JSON.stringify(updated), ownerId, row.data)
      .run();
    if (result.meta.changes === 0) return getSettings(ownerId);
    return updated;
  }
  return settings;
}
/**
 * One ticket the actor may read. By default only the columns any role may receive (ticketColumns): internal readers
 * and Bita (whose text goes to the model provider) never get the team's F2 columns. `byRole` is for answers shown to
 * the actor (the ticket detail): ticketColumnsFor(role), checked again against the live role below.
 */
export async function getTicket(access: AccessContext, id: number, { byRole = false } = {}): Promise<Ticket> {
  const scope = ticketAccessSql(access, 't', 2);
  const values = [id, ...scope.values];
  const bind = (value: string | null) => {
    values.push(value);
    return `$${values.length}`;
  };
  const member = bind(access.member.id),
    role = bind(access.role),
    company = bind(access.member.customerCompanyId ?? null),
    permission = bind(access.member.companyAccess),
    user = bind(access.userId),
    organization = bind(access.organizationId);
  const ticket = await db()
    .prepare(
      `SELECT ${byRole ? ticketColumnsFor(access.role) : ticketColumns} FROM tickets t WHERE t.id = $1 AND ${scope.sql}
    AND EXISTS (SELECT 1 FROM members live WHERE live.id=${member} AND live."ownerId"=t."ownerId" AND live."organizationId"=${organization}
      AND live."userId"=${user} AND live.status='active' AND live.role=${role} AND live."customerCompanyId" IS NOT DISTINCT FROM ${company}::text AND live."companyAccess"=${permission})`,
    )
    .bind(...values)
    .first<Ticket>();
  if (!ticket) throw new ApiError(404, 'El ticket no existe o no tienes acceso.');
  return ticket;
}
export function parseId(raw: string) {
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) < 1)
    throw new ApiError(400, 'El identificador no es válido.');
  return Number(raw);
}
export function checkAssignment(data: { department?: string; assignee?: string }, settings: Settings) {
  if (data.department !== undefined && !settings.departments.includes(data.department))
    throw new ApiError(400, 'Selecciona un departamento válido.');
}
export const ticketColumns =
  '"isTest", id, subject, "requesterName", "requesterEmail", "requesterMemberId", "customerCompanyId", version, department, assignee, "assigneeMemberId", status, priority, "createdAt", "updatedAt", "dueAt", "faultGroup", "faultElement", "requirement", "categorySource", "categoryConfidence"';
/** The keys of ticketColumns: what any answer carries of a ticket (F1: the answer to a new ticket included). */
export const TICKET_RESPONSE_KEYS: readonly string[] = ticketColumns
  .split(',')
  .map(column => column.trim().replace(/"/g, ''));
/**
 * F1: a ticket row (an INSERT … RETURNING *, for instance) as an answer: an allowlist of the ticket columns, so an
 * internal column (ownerId, creationKey, the policy snapshot, or one a later phase adds) never reaches a client.
 */
export function ticketResponse(row: Record<string, unknown>): Ticket {
  return ticketResponseFor(row, 'client');
}
/**
 * F2 (migration 0024): what the team (owner, admin, agent) also receives of a ticket — where the priority came from and
 * the requester's job title and area when it was created. Never a client.
 */
export const STAFF_TICKET_KEYS = [
  'prioritySource',
  'requesterJobTitle',
  'requesterAreaId',
  'requesterAreaName',
  // When the SLA clock started (a reopen restarts it). The desk draws the deadline bar from it (lib/ticket-plazo.ts);
  // it used to arrive only in the PATCH answer (RETURNING *), now in every answer to the team.
  'slaStartedAt',
] as const;
/** F2: the requester's category when the ticket was created. Owner and admin only, as the category itself (F1). */
export const ADMIN_TICKET_KEYS = ['requesterTier'] as const;
const STAFF_RESPONSE_KEYS: readonly string[] = [...TICKET_RESPONSE_KEYS, ...STAFF_TICKET_KEYS];
const ADMIN_RESPONSE_KEYS: readonly string[] = [...STAFF_RESPONSE_KEYS, ...ADMIN_TICKET_KEYS];
/** The ticket keys a role may receive. Deny by default: any other value gets what a client gets. */
export function ticketKeysFor(role: MemberRole): readonly string[] {
  if (role === 'owner' || role === 'admin') return ADMIN_RESPONSE_KEYS;
  if (role === 'agent') return STAFF_RESPONSE_KEYS;
  return TICKET_RESPONSE_KEYS;
}
/** ticketColumns for a role: the SQL list of ticketKeysFor (unqualified, for `FROM tickets t`). */
export function ticketColumnsFor(role: MemberRole): string {
  const extra = ticketKeysFor(role).slice(TICKET_RESPONSE_KEYS.length);
  return extra.length ? `${ticketColumns}, ${extra.map(key => `"${key}"`).join(', ')}` : ticketColumns;
}
/** A ticket row (RETURNING *, SELECT *) as the answer for a role: an allowlist, never the row itself. */
export function ticketResponseFor(row: object, role: MemberRole): Ticket {
  const source = row as Record<string, unknown>;
  return Object.fromEntries(
    ticketKeysFor(role)
      .filter(key => key in source)
      .map(key => [key, source[key]]),
  ) as unknown as Ticket;
}
export const messageColumns =
  'id, "ticketId", author, "authorMemberId", "authorRole", body, "bodyFormat", kind, "createdAt", \'[]\'::jsonb AS attachments';
export const articleColumns = 'id, title, category, body, published, "createdAt", "updatedAt"';
export const asArticle = (row: Article) => ({ ...row, published: Boolean(row.published) });
export type RouteContext = { params: Promise<{ id: string }> };
