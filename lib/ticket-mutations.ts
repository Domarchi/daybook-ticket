import { enqueueAutomationEvent } from './automation';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { ApiError, db, ticketResponseFor } from './server';
import { initialPriorityFrom, NO_REQUESTER_SNAPSHOT, rederivedPriority } from './ticket-priority';
import { lockRequesterSnapshot } from './ticket-requester';
import { acquireTicketWorkLock } from './work-lock';
import { getSettingsInTransaction } from './settings-transaction';
import { getEffectiveServicePolicy } from './service-policies';
import { resolutionDeadline, storedTicketPolicy } from './ticket-sla';
import { recordSlaOutcome } from './agent-metrics';
import { createSatisfactionForResolution } from './satisfaction';
import { canAccessTicket, publicMember, type AccessContext, type MemberRecord } from './access';
import type { Settings, Ticket, TicketEvent } from './types';
import { assertSecurityAccess } from './security';
import { isFinished, statusChangeProblem } from './ticket-status';
import { faultLabel, requirementLabel, storedCategory, validateCategoryCorrection } from './ticket-category-model';
import { assertWorkspaceOperational, lockWorkspaceState } from './workspaces';
import { notificationStatements } from './mail';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => `${JSON.stringify(key)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}
export function operationHash(value: unknown) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

// Hold current membership until commit; authorization cannot use a stale session.
// NO KEY UPDATE also permits foreign-key checks from other members' submissions.
export async function lockAccess(tx: PoolClient, access: AccessContext): Promise<AccessContext> {
  if (access.organizationId !== 'daybook') await lockWorkspaceState(tx, access.ownerId);
  // Interactive requests carry a session. Private workers use their own authenticated job context.
  if (access.sessionId)
    await tx.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))', [
      `security-policy:${access.ownerId}`,
    ]);
  const { rows } = await tx.query(
    'SELECT * FROM members WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3 AND status=\'active\' AND "userId"=$4 FOR NO KEY UPDATE',
    [access.member.id, access.ownerId, access.organizationId, access.userId],
  );
  return confirmedAccess(tx, access, rows[0] as MemberRecord | undefined);
}
/**
 * The same re-read as lockAccess for a READ ONLY snapshot (lib/metrics-snapshot.ts): no row lock and no advisory lock,
 * so no writer waits on it (PostgreSQL also refuses FOR NO KEY UPDATE in a read-only transaction). The membership,
 * workspace and session it checks are those of the snapshot, the same one every later read of the transaction sees.
 */
export async function snapshotAccess(tx: PoolClient, access: AccessContext): Promise<AccessContext> {
  const { rows } = await tx.query(
    'SELECT * FROM members WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3 AND status=\'active\' AND "userId"=$4',
    [access.member.id, access.ownerId, access.organizationId, access.userId],
  );
  return confirmedAccess(tx, access, rows[0] as MemberRecord | undefined);
}
async function confirmedAccess(
  tx: PoolClient,
  access: AccessContext,
  row: MemberRecord | undefined,
): Promise<AccessContext> {
  if (!row) throw new ApiError(403, 'Tu acceso cambió. Inicia sesión nuevamente.');
  const fresh = { ...access, role: row.role, member: publicMember({ ...row, hasAccount: true }) };
  if (access.organizationId !== 'daybook') await assertWorkspaceOperational(access.ownerId, tx, access.workspaceSetup);
  if (access.sessionId) await assertSecurityAccess(fresh, tx);
  return fresh;
}
export async function lockTicket(
  tx: PoolClient,
  access: AccessContext,
  id: number,
): Promise<Ticket & { ownerId: string }> {
  const { rows } = await tx.query('SELECT * FROM tickets WHERE id=$1 AND "ownerId"=$2 FOR UPDATE', [
    id,
    access.ownerId,
  ]);
  const ticket = rows[0];
  if (!ticket || !canAccessTicket(access, ticket)) throw new ApiError(404, 'El ticket no existe o no tienes acceso.');
  return ticket;
}
/**
 * `present` shapes what the caller answers from the stored result, with the role re-read in this transaction: a replay
 * answers with the actor's current role, not the one stored with the first answer (F2: the ticket projection). On a
 * replay it also receives the ticket row locked again in this transaction (`live`).
 * `store` is what operations."resultJson" keeps of the result, and every caller declares it (F2 r4, I-2b: never the
 * row of a ticket or a member — the table is never purged and goes into backups). As a last net, whatever `store`
 * returns is written without the PERSONAL_SNAPSHOT_KEYS, at any level; the answer of the first time is not touched.
 * The reviewed stores and the routes that use them: scripts/operations-personal-data.test.ts.
 */
export async function runOperation<T, R = T>(
  access: AccessContext,
  id: string,
  kind: string,
  payload: unknown,
  work: (tx: PoolClient, fresh: AccessContext) => Promise<T>,
  present: (result: T, fresh: AccessContext, live?: Ticket & { ownerId: string }) => R,
  store: (result: T) => unknown,
): Promise<R> {
  const hash = operationHash(payload);
  return db().transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = await lockAccess(tx, access);
    await tx.query(
      'INSERT INTO operations ("operationId","ownerId","memberId",kind,"requestHash","resultJson","createdAt") VALUES ($1,$2,$3,$4,$5,\'null\',$6) ON CONFLICT ("operationId") DO NOTHING',
      [id, access.ownerId, access.member.id, kind, hash, new Date().toISOString()],
    );
    const { rows } = await tx.query('SELECT * FROM operations WHERE "operationId"=$1 FOR UPDATE', [id]);
    const previous = rows[0];
    if (
      previous.ownerId !== access.ownerId ||
      previous.memberId !== access.member.id ||
      previous.kind !== kind ||
      previous.requestHash !== hash
    )
      throw new ApiError(409, 'Esta operación ya se utilizó con otros datos. Actualiza el envío.');
    if (previous.resultJson !== 'null') {
      const result = JSON.parse(previous.resultJson) as T;
      if (fresh.role === 'client' && (result as { message?: { kind: string } }).message?.kind === 'note')
        throw new ApiError(403, 'Las notas internas están reservadas para el equipo.');
      const ticketId =
        (result as { ticket?: Ticket; message?: { ticketId: number } }).ticket?.id ??
        (result as { message?: { ticketId: number } }).message?.ticketId;
      const live = ticketId ? await lockTicket(tx, fresh, ticketId) : undefined;
      return present(result, fresh, live);
    }
    const result = await work(tx, fresh);
    await tx.query('UPDATE operations SET "resultJson"=$1 WHERE "operationId"=$2 AND "ownerId"=$3', [
      JSON.stringify(store(result), withoutPersonalSnapshotKeys),
      id,
      access.ownerId,
    ]);
    return present(result, fresh);
  });
}
/** The requester snapshot of a ticket (migration 0024): personal data the erasure clears (lib/member-erasure.ts). */
const REQUESTER_SNAPSHOT_KEYS = Object.keys(NO_REQUESTER_SNAPSHOT);
/**
 * F2 r4 (I-2b): the keys operations."resultJson" never keeps, at any level — the requester snapshot of a ticket and the
 * category, job title and area of a member (migrations 0023/0024), all of them cleared by the erasure.
 */
export const PERSONAL_SNAPSHOT_KEYS: readonly string[] = Object.freeze([
  ...REQUESTER_SNAPSHOT_KEYS,
  'userTier',
  'jobTitle',
  'areaId',
]);
/** A JSON.stringify replacer that drops the PERSONAL_SNAPSHOT_KEYS at every level (runOperation's last net). */
function withoutPersonalSnapshotKeys(key: string, value: unknown): unknown {
  return PERSONAL_SNAPSHOT_KEYS.includes(key) ? undefined : value;
}
/** The columns of a replayed ticket taken from the row locked again (`live`), never from the stored copy. */
const LIVE_TICKET_KEYS = [...REQUESTER_SNAPSHOT_KEYS, 'requesterName', 'requesterEmail'];
function withoutKeys(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
}
function onlyKeys(row: object, keys: readonly string[]): Record<string, unknown> {
  const source = row as Record<string, unknown>;
  return Object.fromEntries(keys.filter(key => key in source).map(key => [key, source[key]]));
}
/**
 * F2 r2 (I-2): what operations."resultJson" keeps of a new ticket — the team's projection without the requester
 * snapshot (job title, area, category), nor the internal columns (ownerId, creationKey, the policy snapshot). The
 * table is never purged and goes into backups. It still keeps the requester's name and email (as before F2); a replay
 * answers them from the live ticket, and the erasure does not rewrite them (docs/AISLAMIENTO.md, residual risk).
 */
export function storedTicketResult(result: { ticket: Record<string, unknown> }): { ticket: Record<string, unknown> } {
  return {
    ticket: withoutKeys(ticketResponseFor(result.ticket, 'agent') as unknown as Record<string, unknown>, [
      ...REQUESTER_SNAPSHOT_KEYS,
    ]),
  };
}
/**
 * F2 r4 (I-2b): what operations."resultJson" keeps of a survey answer — the ticket id, so a replay locks the current
 * ticket and re-checks its ACL (runOperation), and the survey the route answers. Never the ticket row.
 */
export function storedSatisfactionResult<S>(result: { ticket: { id: number }; satisfaction: S }): {
  ticket: { id: number };
  satisfaction: S;
} {
  return JSON.parse(
    JSON.stringify(
      { ticket: { id: result.ticket.id }, satisfaction: result.satisfaction },
      withoutPersonalSnapshotKeys,
    ),
  );
}
/**
 * F2 r4: what operations."resultJson" keeps of a new message — the message the route answers (explicit columns, the
 * quote and the mentions as id and name), which a replay answers as is. The snapshot keys are dropped at any level,
 * should a future field bring a member or ticket row.
 */
export function storedMessageResult<M>(result: { message: M }): { message: M } {
  return JSON.parse(JSON.stringify({ message: result.message }, withoutPersonalSnapshotKeys));
}
/**
 * F2: the answer to a ticket result (a new ticket, first time or replayed) for the role re-read in the transaction: a
 * client gets the base columns, an agent adds the priority source and the requester snapshot, owner and admin also the
 * requester category. A replay after a demotion answers with the new role, not the stored row.
 * F2 r2 (I-2): on a replay the snapshot comes from the ticket row locked again (`live`), never from the stored copy.
 * F2 r4 (m-1): so do the requester's name and email — a replay answers nothing of a person erased since then.
 */
export function presentTicketResult<T extends { ticket: Record<string, unknown> }>(
  saved: T,
  fresh: AccessContext,
  live?: object,
): { ticket: Ticket } {
  const row = { ...withoutKeys(saved.ticket, LIVE_TICKET_KEYS), ...onlyKeys(live ?? saved.ticket, LIVE_TICKET_KEYS) };
  return { ticket: ticketResponseFor(row, fresh.role) };
}
export async function recordEvent(
  tx: PoolClient,
  access: AccessContext,
  ticketId: number,
  action: string,
  before: unknown,
  after: unknown,
) {
  const encode = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
  await tx.query(
    'INSERT INTO "ticketEvents" (id,"ownerId","ticketId","actorMemberId","actorName",action,"beforeValue","afterValue","createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [
      crypto.randomUUID(),
      access.ownerId,
      ticketId,
      access.member.id,
      access.member.name,
      action,
      encode(before),
      encode(after),
      new Date().toISOString(),
    ],
  );
}
export async function recordAutomaticAssignmentEvent(
  tx: PoolClient,
  ownerId: string,
  ticketId: number,
  target: { id: string; name: string; ruleId: string },
) {
  await tx.query(
    `INSERT INTO "ticketEvents" (id,"ownerId","ticketId","actorMemberId","actorName",action,"beforeValue","afterValue","createdAt")
    VALUES ($1,$2,$3,NULL,'Daybook Ticket','automatic_assignment',NULL,$4,$5)`,
    [
      crypto.randomUUID(),
      ownerId,
      ticketId,
      JSON.stringify({ memberId: target.id, name: target.name, ruleId: target.ruleId }),
      new Date().toISOString(),
    ],
  );
}
export async function eligibleRecipients(
  tx: PoolClient,
  access: AccessContext,
  ticket: Ticket & { ownerId: string },
  ids: string[],
) {
  if (!ids.length) return [];
  const { rows } = await tx.query(
    'SELECT * FROM members WHERE "ownerId"=$1 AND status=\'active\' AND id=ANY($2::text[])',
    [access.ownerId, [...new Set(ids)].filter(id => id !== access.member.id)],
  );
  return rows
    .filter(row =>
      canAccessTicket(
        { ...access, role: row.role, member: publicMember({ ...row, hasAccount: Boolean(row.userId) }) },
        ticket,
      ),
    )
    .map(row => row.id as string);
}
// Reuse the transaction's connection: an external settings/recipient query here
// can exhaust the pool when multiple clients submit at the same time.
export async function staffNotificationRecipients(
  tx: PoolClient,
  access: AccessContext,
  assigneeId: string | null,
  settings: Settings,
): Promise<string[]> {
  const { rows } = await tx.query(
    "SELECT id FROM members WHERE \"ownerId\"=$1 AND \"organizationId\"=$2 AND status='active' AND role IN ('owner','admin','agent')",
    [access.ownerId, access.organizationId],
  );
  const active = rows.map(row => row.id as string);
  if (settings.notificationMemberIds.length) {
    const selected = new Set([...settings.notificationMemberIds, ...(assigneeId ? [assigneeId] : [])]);
    return active.filter(id => selected.has(id));
  }
  return assigneeId && active.includes(assigneeId) ? [assigneeId] : active;
}
export async function publicReplyRecipients(
  tx: PoolClient,
  access: AccessContext,
  ticket: Ticket & { ownerId: string },
  staffIds: string[],
) {
  if (access.role === 'client')
    return eligibleRecipients(tx, access, ticket, [
      ...staffIds,
      ...(ticket.requesterMemberId ? [ticket.requesterMemberId] : []),
    ]);
  const { rows } = await tx.query(
    'SELECT DISTINCT m.id FROM messages p JOIN members m ON m.id=p."authorMemberId" AND m."ownerId"=p."ownerId" WHERE p."ticketId"=$1 AND p."ownerId"=$2 AND p.kind<>\'note\' AND m.role=\'client\' AND m."companyAccess"=\'manager\'',
    [ticket.id, access.ownerId],
  );
  return eligibleRecipients(tx, access, ticket, [
    ...(ticket.requesterMemberId ? [ticket.requesterMemberId] : []),
    ...rows.map(row => row.id),
  ]);
}
export async function patchTicket(access: AccessContext, id: number, data: Record<string, unknown>, claim = false) {
  return db().transaction(tx => patchTicketInTransaction(tx, access, id, data, claim));
}
/**
 * The body of `patchTicket`, for callers that must change a ticket inside their own transaction (delivering a
 * requirement solves its ticket atomically, F6-B4). The locks it takes are re-entrant within one transaction.
 */
export async function patchTicketInTransaction(
  tx: PoolClient,
  access: AccessContext,
  id: number,
  data: Record<string, unknown>,
  claim = false,
): Promise<{ ticket: Ticket }> {
  await acquireTicketWorkLock(tx, access.ownerId);
  const fresh = await lockAccess(tx, access);
  const settings = await getSettingsInTransaction(tx, access.ownerId);
  if (fresh.role === 'client') throw new ApiError(403, 'Esta acción está disponible solo para el equipo.');
  const old = await lockTicket(tx, fresh, id);
  const assigning = claim || 'assigneeMemberId' in data || 'assignee' in data;
  if (assigning && data.expectedVersion !== old.version)
    throw new ApiError(409, 'El ticket cambió. Revisa su responsable antes de continuar.');
  if (claim && old.assigneeMemberId) throw new ApiError(409, `El ticket ya está asignado a ${old.assignee}.`);
  const changes: Record<string, unknown> = {};
  if (data.isTest !== undefined) {
    if (!['owner', 'admin'].includes(fresh.role))
      throw new ApiError(403, 'Solo los administradores pueden marcar pruebas.');
    if (data.expectedVersion !== old.version) throw new ApiError(409, 'El ticket cambió. Actualiza antes de marcarlo.');
    if (typeof data.isTest !== 'boolean') throw new ApiError(400, 'La marca de prueba no es válida.');
    if (data.isTest !== Boolean(old.isTest)) changes.isTest = data.isTest;
  }
  for (const key of ['subject', 'department', 'priority', 'status'])
    if (data[key] !== undefined && data[key] !== old[key as keyof Ticket]) changes[key] = data[key];
  // F2 (rule 4): a person of the team raising or lowering the priority makes it «Manual»; the deadline is recomputed
  // below from the frozen snapshot and a `priority` event with the actor is recorded. A client never gets here (403).
  if (changes.priority !== undefined && old.prioritySource !== 'manual') changes.prioritySource = 'manual';
  if (changes.status) {
    const problem = statusChangeProblem(old.status, String(changes.status));
    if (problem) throw new ApiError(409, problem);
  }
  let categoryEvent: [string, string] | null = null;
  if (data.category !== undefined) {
    if (data.expectedVersion !== old.version)
      throw new ApiError(409, 'El ticket cambió. Actualiza antes de corregir la clasificación.');
    const category = validateCategoryCorrection(data.category as Parameters<typeof validateCategoryCorrection>[0]);
    if (!category) throw new ApiError(400, 'Selecciona una clasificación válida.');
    const same =
      old.categorySource === 'manual' &&
      (old.faultGroup ?? null) === category.faultGroup &&
      (old.faultElement ?? null) === category.faultElement &&
      (old.requirement ?? null) === category.requirement;
    // Confirming the suggestion as it is also counts: it becomes a person's choice the classifier will not touch.
    if (!same) {
      Object.assign(changes, { ...category, categorySource: 'manual', categoryConfidence: null });
      const describe = (row: {
        faultGroup?: string | null;
        faultElement?: string | null;
        requirement?: string | null;
      }) =>
        `${faultLabel(storedCategory({ ...row, categorySource: 'manual' })?.fault ?? null)} / ${requirementLabel(
          storedCategory({ ...row, categorySource: 'manual' })?.requirement ?? null,
        )}`;
      categoryEvent = [old.categorySource ? describe(old) : 'Sin clasificar', describe(category)];
    }
  }
  if (data.department !== undefined && !settings.departments.includes(String(data.department)))
    throw new ApiError(400, 'Selecciona un departamento válido.');
  if (assigning) {
    const targetId = claim ? fresh.member.id : data.assigneeMemberId;
    if (!claim && data.assignee !== undefined && data.assigneeMemberId === undefined)
      throw new ApiError(400, 'Selecciona una cuenta por su identificador.');
    const { rows } = targetId
      ? await tx.query(
          "SELECT id,name FROM members WHERE id=$1 AND \"ownerId\"=$2 AND status='active' AND role IN ('owner','admin','agent')",
          [targetId, access.ownerId],
        )
      : { rows: [] };
    if (targetId && !rows[0]) throw new ApiError(400, 'Selecciona un agente activo.');
    if ((targetId || null) !== old.assigneeMemberId) {
      changes.assigneeMemberId = targetId || null;
      changes.assignee = rows[0]?.name || '';
    }
  }
  if (data.requesterMemberId !== undefined && data.requesterMemberId !== old.requesterMemberId) {
    if (data.requesterMemberId) {
      const { rows } = await tx.query(
        "SELECT id,name,email FROM members WHERE id=$1 AND \"ownerId\"=$2 AND role='client' AND status<>'revoked' FOR SHARE",
        [data.requesterMemberId, access.ownerId],
      );
      if (!rows[0]) throw new ApiError(400, 'Selecciona una cuenta de cliente habilitada.');
      Object.assign(changes, {
        requesterMemberId: rows[0].id,
        requesterName: rows[0].name,
        requesterEmail: rows[0].email,
      });
    } else changes.requesterMemberId = null;
    // F2 (rule 6): the snapshot follows the new requester (read in this workspace, locked). Only a priority that came
    // from the category is derived again (recorded as a `priority` event below); a manual or default one stays.
    const snapshot = await lockRequesterSnapshot(tx, access.ownerId, changes.requesterMemberId as string | null);
    Object.assign(changes, snapshot);
    const derived =
      data.priority === undefined
        ? rederivedPriority(
            { priority: old.priority, prioritySource: old.prioritySource ?? 'default' },
            snapshot.requesterTier,
          )
        : null;
    if (derived && derived.priority !== old.priority) changes.priority = derived.priority;
    if (derived && derived.prioritySource !== old.prioritySource) changes.prioritySource = derived.prioritySource;
  }
  if (data.customerCompanyId !== undefined && data.customerCompanyId !== old.customerCompanyId) {
    if (!['owner', 'admin'].includes(fresh.role))
      throw new ApiError(403, 'Solo los administradores pueden cambiar la empresa.');
    if (data.customerCompanyId) {
      const { rows } = await tx.query('SELECT id FROM "customerCompanies" WHERE id=$1 AND "ownerId"=$2 FOR SHARE', [
        data.customerCompanyId,
        access.ownerId,
      ]);
      if (!rows[0]) throw new ApiError(400, 'Selecciona una empresa válida.');
    }
    changes.customerCompanyId = data.customerCompanyId || null;
  }
  // F2: every answer is an allowlist by the role re-read in this transaction, never the locked row (SELECT *) itself.
  if (!Object.keys(changes).length) return { ticket: ticketResponseFor(old, fresh.role) };
  const now = new Date().toISOString();
  if (changes.priority) {
    const snapshot = storedTicketPolicy(old);
    changes.dueAt = snapshot
      ? resolutionDeadline(old.slaStartedAt || old.createdAt, changes.priority as Ticket['priority'], snapshot)
      : new Date(
          Date.parse(old.createdAt) + settings.slaHours[changes.priority as keyof typeof settings.slaHours] * 3600000,
        ).toISOString();
  }
  if (changes.status === 'open' && isFinished(old.status)) {
    const snapshot = await getEffectiveServicePolicy(
      tx,
      access.ownerId,
      (changes.customerCompanyId === undefined ? old.customerCompanyId : changes.customerCompanyId) as string | null,
      settings.slaHours,
    );
    changes.slaPolicySnapshot = JSON.stringify(snapshot);
    changes.slaStartedAt = now;
    changes.dueAt = resolutionDeadline(now, (changes.priority || old.priority) as Ticket['priority'], snapshot);
  }
  const resolutionKey =
    changes.status === 'resolved'
      ? await recordSlaOutcome(tx, {
          ownerId: access.ownerId,
          ticketId: id,
          actorMemberId: fresh.member.id,
          startedAt: old.slaStartedAt || null,
          dueAt: String(changes.dueAt || old.dueAt),
          resolvedAt: now,
          customerCompanyId: (changes.customerCompanyId === undefined
            ? old.customerCompanyId
            : changes.customerCompanyId) as string | null,
          policySnapshot: old.slaPolicySnapshot || null,
          // F2 («SLA manipulable»): the priority of the creation next to the one in force now, so a priority lowered
          // before resolving stays visible beside its «met» deadline.
          initialPriority: await initialPriorityOf(tx, access.ownerId, id, old.priority),
          finalPriority: (changes.priority || old.priority) as Ticket['priority'],
        })
      : null;
  changes.updatedAt = now;
  changes.version = old.version + 1;
  const keys = Object.keys(changes);
  const { rows } = await tx.query(
    `UPDATE tickets SET ${keys.map((key, i) => `"${key}"=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1} AND "ownerId"=$${keys.length + 2} RETURNING *`,
    [...Object.values(changes), id, access.ownerId],
  );
  if (resolutionKey)
    await createSatisfactionForResolution(tx, db(), {
      ownerId: access.ownerId,
      ticketId: id,
      resolutionKey,
      resolvedAt: now,
      requesterMemberId: rows[0].requesterMemberId,
      resolverMemberId: fresh.member.id,
      customerCompanyId: rows[0].customerCompanyId,
    });
  for (const key of [
    'isTest',
    'subject',
    'status',
    'priority',
    'assigneeMemberId',
    'customerCompanyId',
    'requesterMemberId',
    'department',
  ])
    if (key in changes) await recordEvent(tx, fresh, id, key, old[key as keyof Ticket], changes[key]);
  if (categoryEvent) await recordEvent(tx, fresh, id, 'category', categoryEvent[0], categoryEvent[1]);
  // Whoever receives a ticket hears about it, unless they took it themselves (a claim, or assigning oneself).
  const assignedTo = changes.assigneeMemberId as string | null | undefined;
  if (assignedTo && assignedTo !== fresh.member.id)
    for (const stmt of notificationStatements(db(), {
      ownerId: access.ownerId,
      event: 'ticket_assigned',
      eventKey: `ticket:${id}:version:${rows[0].version}`,
      recipientMemberId: assignedTo,
      ticketId: id,
    }))
      await db().execute(stmt, tx);
  await enqueueAutomationEvent(tx, fresh, id, `ticket:${id}:version:${rows[0].version}`, 'ticket_updated');
  return { ticket: ticketResponseFor(rows[0], fresh.role) };
}
/**
 * F2: the priority a ticket was created with. Every priority change (manual, or re-derived when the requester changes)
 * records a `priority` event in its own transaction, so the value before the first one is the initial priority; with
 * none, the priority never changed. No extra column: ticketEvents already holds it, by ticket, in this workspace.
 * Rule (F2 r2, m-4; docs/AISLAMIENTO.md): ticketEvents is never purged while its ticket exists — a purge would turn a
 * lowered priority into the initial one and hide it from «Prioridad bajada».
 */
async function initialPriorityOf(
  tx: PoolClient,
  ownerId: string,
  ticketId: number,
  current: Ticket['priority'],
): Promise<Ticket['priority']> {
  const { rows } = await tx.query(
    'SELECT "beforeValue" FROM "ticketEvents" WHERE "ownerId"=$1 AND "ticketId"=$2 AND action=\'priority\' ORDER BY "createdAt",id LIMIT 1',
    [ownerId, ticketId],
  );
  return initialPriorityFrom(rows[0]?.beforeValue, current);
}
export async function ticketEvents(tx: PoolClient, ownerId: string, id: number): Promise<TicketEvent[]> {
  return (
    await tx.query(
      'SELECT id,"ticketId","actorMemberId","actorName",action,"beforeValue","afterValue","createdAt" FROM "ticketEvents" WHERE "ownerId"=$1 AND "ticketId"=$2 ORDER BY "createdAt",id',
      [ownerId, id],
    )
  ).rows;
}
