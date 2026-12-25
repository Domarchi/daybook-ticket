import { type AccessContext } from './access';
import { ApiError, db, getTicket, ticketColumnsFor } from './server';
import { ticketReadScope as scopeFor } from './ticket-read-scope';
import { hydrateMessageReferences } from './ticket-collaboration';
import type { Message, Ticket } from './types';
import { FINISHED_SQL } from './ticket-status';
import {
  decodeTicketCursor,
  ELEVATED_PRIORITY_SQL,
  encodeTicketCursor,
  literalSearchPattern,
  type TicketSearchQuery,
} from './ticket-search-query';

export interface TicketCounts {
  all: number;
  /** Not finished: Sin asignar + En proceso. */
  active: number;
  unassigned: number;
  inProgress: number;
  resolved: number;
  closed: number;
  mine: number;
  overdue: number;
  /** «Prioridad alta»: not finished and high or urgent now (queue=open&priority=elevated). */
  elevated: number;
  /**
   * The Resumen's «Mis tickets»: the same cards with agent=<me>. «Sin asignar» has no field: a ticket of mine has a
   * responsible, so that scope does not show the card (lib/overview-cards.ts).
   */
  mineInProgress: number;
  mineResolved: number;
  mineOverdue: number;
  mineElevated: number;
}
export function emptyTicketCounts(): TicketCounts {
  return {
    all: 0,
    active: 0,
    unassigned: 0,
    inProgress: 0,
    resolved: 0,
    closed: 0,
    mine: 0,
    overdue: 0,
    elevated: 0,
    mineInProgress: 0,
    mineResolved: 0,
    mineOverdue: 0,
    mineElevated: 0,
  };
}
/** The Resumen's «Prioridad alta» block: the first five by deadline, of the whole workspace and assigned to me. */
export interface ElevatedTickets {
  all: Ticket[];
  mine: Ticket[];
}
export interface TicketPage {
  items: Ticket[];
  total: number;
  nextCursor: string | null;
}
export interface TicketDepartmentCount {
  department: string;
  total: number;
}
export interface TicketContact {
  email: string;
  name: string;
  total: number;
  active: number;
  /** From the person's membership in this workspace, when the requester has one. */
  companyName: string | null;
  phone: string | null;
  /** IDs of the active equipment assigned to them. */
  equipment: string[];
}
export interface ContactPage {
  items: TicketContact[];
  total: number;
  nextCursor: string | null;
}
export interface ConversationPage {
  ticket: Ticket;
  messages: Message[];
  nextCursor: string | null;
}

export async function getTicketCounts(access: AccessContext, now = new Date().toISOString()): Promise<TicketCounts> {
  const scope = scopeFor(access),
    member = scope.bind(access.member.id),
    time = scope.bind(now);
  const result = await db()
    .prepare(
      `SELECT count(*)::int AS "all",
    count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL})::int AS active,
    count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL} AND t."assigneeMemberId" IS NULL)::int AS unassigned,
    count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL} AND t."assigneeMemberId" IS NOT NULL)::int AS "inProgress",
    count(*) FILTER (WHERE t.status='resolved')::int AS resolved,
    count(*) FILTER (WHERE t.status='closed')::int AS closed,
    count(*) FILTER (WHERE t."assigneeMemberId"=${member})::int AS mine,
    count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL} AND t."dueAt"<${time})::int AS overdue,
    count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL} AND t.priority IN ${ELEVATED_PRIORITY_SQL})::int AS elevated,
    count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL} AND t."assigneeMemberId"=${member})::int AS "mineInProgress",
    count(*) FILTER (WHERE t.status='resolved' AND t."assigneeMemberId"=${member})::int AS "mineResolved",
    count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL} AND t."dueAt"<${time} AND t."assigneeMemberId"=${member})::int AS "mineOverdue",
    count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL} AND t.priority IN ${ELEVATED_PRIORITY_SQL} AND t."assigneeMemberId"=${member})::int AS "mineElevated"
    FROM tickets t WHERE ${scope.sql}`,
    )
    .bind(...scope.values)
    .first<TicketCounts>();
  return result ?? emptyTicketCounts();
}

/**
 * «Prioridad alta» of the Resumen: up to `limit` tickets still open with priority high or urgent, nearest deadline
 * first, under the same scopeFor as the list. Only the team sees the Resumen; a client is refused before any read.
 */
export async function getElevatedTickets(
  access: AccessContext,
  { mine = false, limit = 5 }: { mine?: boolean; limit?: number } = {},
): Promise<Ticket[]> {
  if (access.role === 'client') throw new ApiError(403, 'El resumen está disponible solo para el equipo.');
  const scope = scopeFor(access);
  const assigned = mine ? ` AND t."assigneeMemberId"=${scope.bind(access.member.id)}` : '';
  const size = scope.bind(limit);
  return (
    await db()
      .prepare(
        `SELECT ${ticketColumnsFor(access.role)} FROM tickets t WHERE ${scope.sql} AND t.status NOT IN ${FINISHED_SQL} AND t.priority IN ${ELEVATED_PRIORITY_SQL}${assigned} ORDER BY t."dueAt" ASC NULLS LAST,t.id ASC LIMIT ${size}`,
      )
      .bind(...scope.values)
      .all<Ticket>()
  ).results;
}

export async function getTicketDepartments(access: AccessContext): Promise<TicketDepartmentCount[]> {
  const scope = scopeFor(access);
  return (
    await db()
      .prepare(
        `SELECT t.department,count(*)::int AS total FROM tickets t WHERE ${scope.sql} GROUP BY t.department ORDER BY t.department`,
      )
      .bind(...scope.values)
      .all<TicketDepartmentCount>()
  ).results;
}

export async function getTicketPage(access: AccessContext, query: TicketSearchQuery): Promise<TicketPage> {
  const scope = scopeFor(access);
  const filters = [scope.sql];
  if (query.queue === 'mine') filters.push(`t."assigneeMemberId"=${scope.bind(access.member.id)}`);
  else if (query.queue === 'unassigned')
    filters.push(`t."assigneeMemberId" IS NULL AND t.status NOT IN ${FINISHED_SQL}`);
  else if (query.queue === 'inprogress')
    filters.push(`t."assigneeMemberId" IS NOT NULL AND t.status NOT IN ${FINISHED_SQL}`);
  // "open" and "pending" survive in saved filters from before the four states; both mean work still under way.
  else if (query.queue === 'open' || query.queue === 'pending') filters.push(`t.status NOT IN ${FINISHED_SQL}`);
  else if (query.queue === 'overdue')
    filters.push(`t.status NOT IN ${FINISHED_SQL} AND t."dueAt"<${scope.bind(new Date().toISOString())}`);
  else if (query.queue !== 'all') filters.push(`t.status=${scope.bind(query.queue)}`);
  if (query.priority === 'elevated') filters.push(`t.priority IN ${ELEVATED_PRIORITY_SQL}`);
  else if (query.priority !== 'all') filters.push(`t.priority=${scope.bind(query.priority)}`);
  if (query.department !== 'all') filters.push(`t.department=${scope.bind(query.department)}`);
  if (query.category === 'unclassified') filters.push(`t."categorySource" IS NULL`);
  else if (query.category === 'requests') filters.push(`t."faultGroup" IS NULL AND t.requirement IS NOT NULL`);
  else if (query.category !== 'all') filters.push(`t."faultGroup"=${scope.bind(query.category)}`);
  if (query.company !== 'all')
    filters.push(
      query.company === 'none' ? `t."customerCompanyId" IS NULL` : `t."customerCompanyId"=${scope.bind(query.company)}`,
    );
  if (query.agent !== 'all')
    filters.push(
      query.agent === 'none' ? `t."assigneeMemberId" IS NULL` : `t."assigneeMemberId"=${scope.bind(query.agent)}`,
    );
  if (query.q) {
    const pattern = scope.bind(literalSearchPattern(query.q));
    // Visibility is applied inside EXISTS as well as to the ticket. Neither private
    // note matches nor note text can affect a client's result or result count.
    filters.push(`(concat_ws(' ',t.id::text,t.subject,t."requesterName",t."requesterEmail",t.department) ILIKE ${pattern} ESCAPE E'\\\\' OR EXISTS (
      SELECT 1 FROM messages search_message WHERE search_message."ownerId"=t."ownerId" AND search_message."ticketId"=t.id
      ${access.role === 'client' ? "AND search_message.kind<>'note'" : ''} AND search_message.body ILIKE ${pattern} ESCAPE E'\\\\'))`);
  }
  const where = filters.join(' AND '),
    countValues = [...scope.values];
  const cursor = decodeTicketCursor(query.cursor);
  const boundary = cursor ? ` AND (t."updatedAt",t.id)<(${scope.bind(cursor.at)},${scope.bind(cursor.id)})` : '';
  const size = scope.bind(query.limit + 1);
  const [page, count] = await Promise.all([
    db()
      .prepare(
        // F2: the columns of the actor's role (scopeFor checks that role is the live one): a client never gets the
        // priority source nor the requester snapshot; an agent never the category.
        `SELECT ${ticketColumnsFor(access.role)} FROM tickets t WHERE ${where}${boundary} ORDER BY t."updatedAt" DESC,t.id DESC LIMIT ${size}`,
      )
      .bind(...scope.values)
      .all<Ticket>(),
    db()
      .prepare(`SELECT count(*)::int AS total FROM tickets t WHERE ${where}`)
      .bind(...countValues)
      .first<{ total: number }>(),
  ]);
  const items = page.results.slice(0, query.limit),
    last = items.at(-1);
  return {
    items,
    total: count?.total ?? 0,
    nextCursor:
      page.results.length > query.limit && last ? encodeTicketCursor({ at: last.updatedAt, id: last.id }) : null,
  };
}

export async function getConversationPage(
  access: AccessContext,
  ticketId: number,
  limit = 50,
  cursorValue: string | null = null,
): Promise<ConversationPage> {
  const ticket = await getTicket(access, ticketId, { byRole: true });
  const scope = scopeFor(access);
  const id = scope.bind(ticketId),
    cursor = decodeTicketCursor(cursorValue);
  const boundary = cursor ? ` AND (m."createdAt",m.id)<(${scope.bind(cursor.at)},${scope.bind(cursor.id)})` : '';
  const size = scope.bind(limit + 1);
  const result = await db()
    .prepare(
      `SELECT m.id,m."replyToMessageId",m."ticketId",m.author,m."authorMemberId",m."authorRole",m.body,m."bodyFormat",m.kind,m."createdAt",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'size',a.size,'contentType',a."contentType") ORDER BY a."createdAt",a.id)
        FROM attachments a WHERE a."ownerId"=m."ownerId" AND a."messageId"=m.id AND a."ticketId"=m."ticketId" AND a.kind=m.kind AND a.status='attached'),'[]'::jsonb) AS attachments
    FROM messages m JOIN tickets t ON t.id=m."ticketId" AND t."ownerId"=m."ownerId"
    WHERE ${scope.sql} AND t.id=${id}${access.role === 'client' ? " AND m.kind<>'note'" : ''}${boundary}
    ORDER BY m."createdAt" DESC,m.id DESC LIMIT ${size}`,
    )
    .bind(...scope.values)
    .all<Message>();
  const messages = result.results.slice(0, limit),
    oldest = messages.at(-1);
  if (!messages.length) {
    // A concurrent membership change must not return the ticket read above.
    const currentScope = scopeFor(access);
    const currentId = currentScope.bind(ticketId);
    const permitted = await db()
      .prepare(`SELECT t.id FROM tickets t WHERE ${currentScope.sql} AND t.id=${currentId}`)
      .bind(...currentScope.values)
      .first();
    if (!permitted) throw new ApiError(404, 'El ticket no existe o no tienes acceso.');
  }
  return {
    ticket,
    messages: await hydrateMessageReferences(access, messages.reverse()),
    nextCursor:
      result.results.length > limit && oldest ? encodeTicketCursor({ at: oldest.createdAt, id: oldest.id }) : null,
  };
}

export async function getContactPage(
  access: AccessContext,
  limit = 50,
  cursor: string | null = null,
  query: string | null = null,
): Promise<ContactPage> {
  if (access.role === 'client') throw new ApiError(403, 'El directorio está disponible solo para el equipo.');
  if (cursor && (cursor.length > 254 || /[\u0000-\u001f]/.test(cursor)))
    throw new ApiError(400, 'La página solicitada no es válida.');
  const text = query?.trim() ?? '';
  if (text.length > 120 || /[\u0000-\u001f]/.test(text)) throw new ApiError(400, 'La búsqueda no es válida.');
  const scope = scopeFor(access);
  // Name, email or the company of the person's membership; the pattern is literal (no wildcards from the user).
  if (text) {
    const pattern = scope.bind(literalSearchPattern(text));
    scope.sql += ` AND (concat_ws(' ',t."requesterName",t."requesterEmail") ILIKE ${pattern} ESCAPE E'\\\\' OR EXISTS (
      SELECT 1 FROM members sm JOIN "customerCompanies" sc ON sc.id=sm."customerCompanyId" AND sc."ownerId"=sm."ownerId"
      WHERE sm."ownerId"=t."ownerId" AND lower(sm.email)=lower(t."requesterEmail") AND sc.name ILIKE ${pattern} ESCAPE E'\\\\'))`;
  }
  const countValues = [...scope.values];
  const boundary = cursor ? ` HAVING t."requesterEmail">${scope.bind(cursor)}` : '';
  const size = scope.bind(limit + 1);
  const [result, count] = await Promise.all([
    db()
      .prepare(
        `SELECT t."requesterEmail" AS email,min(t."requesterName") AS name,count(*)::int AS total,count(*) FILTER (WHERE t.status NOT IN ${FINISHED_SQL})::int AS active
      FROM tickets t WHERE ${scope.sql} GROUP BY t."requesterEmail"${boundary} ORDER BY t."requesterEmail" LIMIT ${size}`,
      )
      .bind(...scope.values)
      .all<Pick<TicketContact, 'email' | 'name' | 'total' | 'active'>>(),
    db()
      .prepare(`SELECT count(DISTINCT t."requesterEmail")::int AS total FROM tickets t WHERE ${scope.sql}`)
      .bind(...countValues)
      .first<{ total: number }>(),
  ]);
  const page = result.results.slice(0, limit);
  const people = new Map<string, { companyName: string | null; phone: string | null; equipment: string[] | null }>();
  if (page.length) {
    // Company, phone and equipment of the requesters who are members of this workspace (one query per page).
    const found = await db()
      .prepare(
        `SELECT lower(m.email) AS email,c.name AS "companyName",m.phone,
          (SELECT array_agg(a."assetTag" ORDER BY a."assetTag") FROM "customerAssets" a
            WHERE a."ownerId"=m."ownerId" AND a."assignedContactMemberId"=m.id AND NOT a.archived AND a."assetTag" IS NOT NULL) AS equipment
        FROM members m LEFT JOIN "customerCompanies" c ON c.id=m."customerCompanyId" AND c."ownerId"=m."ownerId"
        WHERE m."ownerId"=$1 AND m.role='client' AND m.status<>'revoked'
          AND lower(m.email) IN (SELECT lower(value) FROM json_array_elements_text($2::json))`,
      )
      .bind(access.ownerId, JSON.stringify(page.map(item => item.email)))
      .all<{ email: string; companyName: string | null; phone: string | null; equipment: string[] | null }>();
    for (const row of found.results) people.set(row.email, row);
  }
  const items = page.map(item => {
    const person = people.get(item.email.toLowerCase());
    return {
      ...item,
      companyName: person?.companyName ?? null,
      phone: person?.phone ?? null,
      equipment: person?.equipment ?? [],
    };
  });
  return {
    items,
    total: count?.total ?? 0,
    nextCursor: result.results.length > limit ? (items.at(-1)?.email ?? null) : null,
  };
}
