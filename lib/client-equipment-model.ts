/**
 * The equipment asked for when a client is invited ("ID del equipo", F6-A). Pure: shared by the form and the API.
 * The kinds are the equipment elements of the ticket classification (F5), so a report can join both.
 */
import { z } from 'zod';
import { FAULT_GROUPS } from './ticket-category-model';
import { assetTagProblem } from './asset-tag';
import { contactPhoneProblem } from './contact-phone';
import type { TicketStatus } from './ticket-status';

export const EQUIPMENT_KINDS = FAULT_GROUPS[0].elements.map(element => ({ id: element.id, label: element.label }));
export type EquipmentKind = (typeof FAULT_GROUPS)[0]['elements'][number]['id'];
const KIND_IDS = EQUIPMENT_KINDS.map(kind => kind.id) as [EquipmentKind, ...EquipmentKind[]];

export function equipmentKindLabel(kind: string): string {
  return EQUIPMENT_KINDS.find(item => item.id === kind)?.label ?? 'Equipo';
}

export const SERIAL_MAX_LENGTH = 120;
export const MODEL_MAX_LENGTH = 120;

/** Trims, collapses inner spaces and upper-cases, so « 5cg 1234 » and «5CG 1234» are the same serial number. */
export function normalizeSerial(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toUpperCase();
}
/** The serial number is required (Fase 7). Returns the message to show, or null. */
export function serialProblem(raw: unknown): string | null {
  const serial = typeof raw === 'string' ? normalizeSerial(raw) : '';
  if (!serial) return 'Indica el número de serie del equipo.';
  if (serial.length > SERIAL_MAX_LENGTH) return `El número de serie admite hasta ${SERIAL_MAX_LENGTH} caracteres.`;
  if (/[\u0000-\u001f\u007f]/.test(serial) || !/[A-Z0-9]/.test(serial))
    return 'El número de serie debe tener letras o números, como aparece en la etiqueta del fabricante.';
  return null;
}
/** «Marca y modelo»: optional, one line. */
export function normalizeModel(raw: string | null | undefined): string {
  return (raw ?? '').trim().replace(/\s+/g, ' ').slice(0, MODEL_MAX_LENGTH);
}

/**
 * The serial number to keep for a piece of equipment that may already have one. A different serial from the one
 * recorded is an error (the ID or the serial was mistyped): it is never overwritten silently.
 */
export function serialMismatchProblem(tag: string, recorded: string, given: string): string | null {
  const before = normalizeSerial(recorded);
  return before && before !== normalizeSerial(given)
    ? `El equipo ${tag} tiene registrada la serie ${before}. Revisa el ID o la serie.`
    : null;
}
/** Another piece of equipment of the workspace already has this serial number. */
export function duplicateSerialProblem(serial: string, other: { assetTag: string | null; archived: boolean }): string {
  const name = other.assetTag ? `el equipo ${other.assetTag}` : 'otro equipo';
  return other.archived
    ? `La serie ${serial} ya está en ${name}, dado de baja. Reactívalo en el inventario en vez de registrarlo de nuevo.`
    : `La serie ${serial} ya está registrada en ${name}. Revisa la serie o busca ese equipo en el inventario.`;
}

const serialField = z.string().max(200);
const modelField = z.string().trim().max(MODEL_MAX_LENGTH).optional();
/** What the invite form sends. ID and serial are checked with their own rules so the message names the rule. */
export const inviteEquipmentSchema = z
  .object({
    assetTag: z.string().max(200),
    kind: z.enum(KIND_IDS),
    serial: serialField,
    model: modelField,
  })
  .strict();
export type InviteEquipment = z.infer<typeof inviteEquipmentSchema>;

/**
 * The rule for a new client: a company and a contact mobile are required. The equipment is optional (10 dic 2026):
 * when the administrator does not have it, the person registers it the first time they enter («Confirma tu
 * equipo»). Equipment that is given is checked in full (ID and serial). Staff accounts never carry equipment or a
 * contact phone. Returns the message to show, or null.
 */
export function clientInviteProblem(input: {
  role: string;
  customerCompanyId?: string | null;
  equipment?: InviteEquipment | null;
  phone?: string | null;
}): string | null {
  if (input.role !== 'client') {
    if (input.equipment) return 'Solo las cuentas de cliente registran un equipo al invitarlas.';
    return input.phone ? 'Solo las cuentas de cliente registran un celular de contacto.' : null;
  }
  if (!input.customerCompanyId) return 'Selecciona la empresa del cliente. Si no existe, créala primero en «Empresas».';
  if (!input.equipment) return contactPhoneProblem(input.phone);
  return (
    assetTagProblem(input.equipment.assetTag) ??
    serialProblem(input.equipment.serial) ??
    contactPhoneProblem(input.phone)
  );
}

/** What happens to an inventory ID that already exists, decided from its current row. Null means "assign it". */
export function existingEquipmentProblem(
  tag: string,
  current: { companyId: string; archived: boolean; assignedName: string | null },
  companyId: string,
): string | null {
  if (current.archived) return `El equipo ${tag} está dado de baja. Usa otro ID o reactívalo en el inventario.`;
  if (current.companyId !== companyId) return `El equipo ${tag} pertenece a otra empresa.`;
  if (current.assignedName) return `El equipo ${tag} ya está asignado a ${current.assignedName}.`;
  return null;
}

/** The equipment inventory as the staff sees it (F6-A2). */
export type EquipmentItem = {
  id: string;
  assetTag: string | null;
  name: string;
  category: string;
  serial: string;
  /** «Marca y modelo», '' when unknown. */
  model: string;
  companyId: string;
  companyName: string;
  assignedMemberId: string | null;
  assignedName: string | null;
  /** Dado de baja: out of the active inventory, the client's equipment and new tickets. */
  archived: boolean;
  version: number;
  updatedAt: string;
};
export type EquipmentClient = {
  id: string;
  name: string;
  email: string;
  companyId: string | null;
  companyName: string | null;
};
export type EquipmentInventory = {
  equipment: EquipmentItem[];
  /** Active clients of a company: who equipment can be assigned to. */
  clients: EquipmentClient[];
  /** Clients without any active equipment, including older accounts and those without a company. */
  clientsWithoutEquipment: EquipmentClient[];
};
/** «incomplete»: active equipment still without a serial number (registered before it was required). */
export const EQUIPMENT_FILTERS = ['all', 'unassigned', 'assigned', 'incomplete', 'archived'] as const;
export type EquipmentFilter = (typeof EQUIPMENT_FILTERS)[number];
export function isEquipmentFilter(value: unknown): value is EquipmentFilter {
  return typeof value === 'string' && (EQUIPMENT_FILTERS as readonly string[]).includes(value);
}

const uuid = z.string().uuid('Selecciona una opción válida.');
export const createEquipmentSchema = z
  .object({
    companyId: uuid,
    assetTag: z.string().max(200),
    kind: z.enum(KIND_IDS),
    serial: serialField,
    model: modelField,
    assignedMemberId: uuid.nullable().optional(),
  })
  .strict();
export const assignEquipmentSchema = z
  .object({ expectedVersion: z.number().int().min(0), assignedMemberId: uuid.nullable() })
  .strict();
/** «Dar de baja» (archived: true) or «Reactivar» (archived: false). */
export const archiveEquipmentSchema = z
  .object({ expectedVersion: z.number().int().min(0), archived: z.boolean() })
  .strict();
/** What a change to one piece of equipment sends: an assignment, or taking it out of or back into the inventory. */
export const equipmentChangeSchema = z.union([assignEquipmentSchema, archiveEquipmentSchema]);

/** Equipment goes only to an active client of its own company. Returns the message to show, or null. */
export function assigneeProblem(
  member: { role: string; status: string; customerCompanyId: string | null } | null,
  companyId: string,
): string | null {
  if (!member || member.role !== 'client' || member.status === 'revoked')
    return 'Solo puedes asignar el equipo a un cliente con acceso.';
  if (member.customerCompanyId !== companyId) return 'Ese cliente pertenece a otra empresa que el equipo.';
  return null;
}

/** A piece of equipment as its owner, or a ticket that names it, sees it (F6-A2b). */
export type OwnEquipment = {
  id: string;
  assetTag: string | null;
  name: string;
  category: string;
  serial: string;
  model: string;
  companyName: string;
};
/** How a piece of equipment is named in a list or a select. */
export function equipmentLabel(item: Pick<OwnEquipment, 'assetTag' | 'name' | 'category'>): string {
  return item.assetTag ? `${item.assetTag} · ${item.category}` : item.name;
}
/** A ticket can name one piece of equipment, and only one that belongs to the person it is for. */
export function ticketEquipmentProblem(
  asset: { assignedMemberId: string | null; archived: boolean } | null,
  requesterMemberId: string | null,
): string | null {
  if (!asset || asset.archived) return 'Ese equipo no existe en este espacio o fue dado de baja.';
  if (!requesterMemberId || asset.assignedMemberId !== requesterMemberId)
    return 'Elige un equipo asignado a la persona que hace la solicitud.';
  return null;
}

/** One line of a piece of equipment's history, newest first (F6-A3). */
export type EquipmentHistoryEntry = { at: string; actorName: string | null; text: string };
/** A ticket that named a piece of equipment, newest first. */
export type EquipmentTicket = {
  id: number;
  subject: string;
  status: TicketStatus;
  assigneeMemberId: string | null;
  linkedAt: string;
};
export type EquipmentHistory = { entries: EquipmentHistoryEntry[]; tickets: EquipmentTicket[] };
/** At most this many history lines and tickets are shown for one piece of equipment. */
export const EQUIPMENT_HISTORY_LIMIT = 50;

type Snapshot = { assignedContactMemberId?: unknown; archived?: unknown } | null;
const holder = (row: Snapshot) =>
  typeof row?.assignedContactMemberId === 'string' ? row.assignedContactMemberId : null;

/** The member ids a history entry mentions, so their names can be read in one query. */
export function equipmentHistoryMemberIds(rows: { before: Snapshot; after: Snapshot }[]): string[] {
  const ids = new Set<string>();
  for (const row of rows) for (const id of [holder(row.before), holder(row.after)]) if (id) ids.add(id);
  return [...ids];
}

/**
 * How one recorded change reads in the history. `before` is null when the equipment was registered. Names come
 * from `names`; an id that is not there (an account from elsewhere) reads as «otra cuenta».
 */
export function describeEquipmentChange(before: Snapshot, after: Snapshot, names: ReadonlyMap<string, string>): string {
  const name = (id: string) => names.get(id) ?? 'otra cuenta';
  const from = holder(before),
    to = holder(after);
  if (!before) return to ? `Registrado y asignado a ${name(to)}` : 'Registrado sin asignar';
  if (!before.archived && after?.archived) return from ? `Dado de baja (estaba con ${name(from)})` : 'Dado de baja';
  if (before.archived && !after?.archived) return 'Reactivado sin asignar';
  if (from !== to) {
    if (!from) return `Asignado a ${name(to!)}`;
    if (!to) return `Liberado (estaba con ${name(from)})`;
    return `Reasignado de ${name(from)} a ${name(to)}`;
  }
  return 'Datos del equipo actualizados';
}

/**
 * «Confirma tu equipo» (Fase 7, L4): what the portal still needs from a client. A client without active equipment
 * registers one; equipment registered before the serial number was required gets it from its holder.
 */
export type OwnEquipmentNeed =
  { kind: 'register' } | { kind: 'complete'; items: OwnEquipment[] } | { kind: 'no-company' } | null;
export function ownEquipmentNeed(items: OwnEquipment[], hasCompany: boolean): OwnEquipmentNeed {
  if (!items.length) return hasCompany ? { kind: 'register' } : { kind: 'no-company' };
  const missing = items.filter(item => !normalizeSerial(item.serial));
  return missing.length ? { kind: 'complete', items: missing } : null;
}
/** What a client sends to register their own equipment: the same fields as the invite form. */
export const registerOwnEquipmentSchema = inviteEquipmentSchema;
/** What a client sends to complete equipment that has no serial number yet. */
export const completeOwnEquipmentSchema = z.object({ serial: serialField, model: modelField }).strict();
/**
 * A client is never told which other equipment or person holds an ID or a serial: the team checks it from a ticket.
 * These are the messages the client sees instead of the staff ones.
 */
export const OWN_EQUIPMENT_MESSAGES = {
  tagTaken: (tag: string) =>
    `El ID ${tag} ya está registrado. Revisa la etiqueta o crea un ticket para que el equipo lo revise.`,
  serialTaken:
    'Esa serie ya está registrada en otro equipo. Revisa la etiqueta o crea un ticket para que lo revisemos.',
  alreadyHasEquipment: 'Ya tienes un equipo registrado. Para agregar otro, crea un ticket o pídelo como requerimiento.',
  alreadyComplete: 'Este equipo ya tiene su número de serie. Si no es correcto, crea un ticket para corregirlo.',
  noCompany: 'Tu cuenta aún no tiene empresa. Crea un ticket para que el equipo registre tu equipo.',
} as const;
