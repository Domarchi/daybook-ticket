/**
 * F1 — the area catalog of a workspace (memberAreas, migration 0023). The team reads it; only an administrator
 * creates, renames, archives or restores an area, inside the workspace work lock and with the actor re-read. There is
 * no delete: an archived area keeps the people that point at it and cannot be chosen for anyone new.
 * Isolation: every statement filters by the context's "ownerId"; the database also refuses, through the composite
 * foreign key members(areaId, ownerId) → memberAreas(id, ownerId), a person of one workspace in an area of another.
 */
import type { PoolClient } from 'pg';
import { requireAdmin, requireStaff, type AccessContext } from './access';
import { MAX_AREAS } from './member-attributes-model';
import { recordSecurityEvent } from './security';
import { ApiError, db } from './server';
import { lockAccess } from './ticket-mutations';
import type { MemberArea } from './types';
import { acquireTicketWorkLock } from './work-lock';
import type { Database } from '../db/database';

const areaColumns = 'id,name,archived,version,"createdAt","updatedAt"';
const DUPLICATE = 'Ya hay un área activa con ese nombre.';
const CHANGED = 'El área cambió. Actualiza la lista antes de guardar.';

/**
 * The areas the actor may see. The team (owner, admin, agent): the whole catalog, active first, archived included so
 * a person in an archived area still shows its name. A client: only their own area, as `{ id, name }`, or nothing.
 * GET /api/areas is for the team only (requireStaff in the route); /api/workspace uses the client branch.
 */
export async function listMemberAreas(access: AccessContext, database: Database = db()): Promise<MemberArea[]> {
  if (access.role === 'client') {
    if (!access.member.areaId) return [];
    return (
      await database
        .prepare('SELECT id,name FROM "memberAreas" WHERE id=$1 AND "ownerId"=$2')
        .bind(access.member.areaId, access.ownerId)
        .all<MemberArea>()
    ).results;
  }
  requireStaff(access);
  return (
    await database
      .prepare(`SELECT ${areaColumns} FROM "memberAreas" WHERE "ownerId"=$1 ORDER BY archived, lower(name), id`)
      .bind(access.ownerId)
      .all<MemberArea>()
  ).results;
}

async function withAreaAdmin<T>(
  access: AccessContext,
  database: Database,
  work: (tx: PoolClient, fresh: AccessContext) => Promise<T>,
): Promise<T> {
  requireAdmin(access);
  return database.transaction(async tx => {
    // The same lock as invitations, imports and member changes: an area is never archived halfway through one.
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = requireAdmin(await lockAccess(tx, access));
    return work(tx, fresh);
  });
}

async function activeNameTaken(tx: PoolClient, ownerId: string, name: string, except: string | null) {
  const { rowCount } = await tx.query(
    'SELECT 1 FROM "memberAreas" WHERE "ownerId"=$1 AND lower(name)=lower($2) AND NOT archived AND id IS DISTINCT FROM $3 LIMIT 1',
    [ownerId, name, except],
  );
  return Boolean(rowCount);
}

export async function createMemberArea(
  access: AccessContext,
  input: { name: string },
  database: Database = db(),
): Promise<MemberArea> {
  return withAreaAdmin(access, database, async (tx, fresh) => {
    const total = (
      await tx.query<{ total: number }>('SELECT count(*)::integer AS total FROM "memberAreas" WHERE "ownerId"=$1', [
        fresh.ownerId,
      ])
    ).rows[0].total;
    if (total >= MAX_AREAS)
      throw new ApiError(
        400,
        `Puedes tener hasta ${MAX_AREAS} áreas, contando las archivadas. Cambia el nombre de una o reactiva una archivada.`,
      );
    if (await activeNameTaken(tx, fresh.ownerId, input.name, null)) throw new ApiError(409, DUPLICATE);
    const now = new Date().toISOString(),
      id = crypto.randomUUID();
    const { rows } = await tx.query<MemberArea>(
      `INSERT INTO "memberAreas" (id,"ownerId",name,archived,version,"createdAt","updatedAt") VALUES ($1,$2,$3,false,0,$4,$4) RETURNING ${areaColumns}`,
      [id, fresh.ownerId, input.name, now],
    );
    await recordSecurityEvent(tx, fresh, 'configuration_changed', `member_area:${id}`, {
      area: { before: null, after: { name: input.name, archived: false } },
    });
    return rows[0];
  });
}

export async function updateMemberArea(
  access: AccessContext,
  id: string,
  input: { expectedVersion: number; name?: string; archived?: boolean },
  database: Database = db(),
): Promise<MemberArea> {
  return withAreaAdmin(access, database, async (tx, fresh) => {
    const old = (
      await tx.query<MemberArea & { version: number; archived: boolean }>(
        `SELECT ${areaColumns} FROM "memberAreas" WHERE id=$1 AND "ownerId"=$2 FOR UPDATE`,
        [id, fresh.ownerId],
      )
    ).rows[0];
    // Another workspace's area answers exactly as one that does not exist.
    if (!old) throw new ApiError(404, 'El área no existe o ya no está disponible.');
    if (old.version !== input.expectedVersion) throw new ApiError(409, CHANGED);
    const name = input.name ?? old.name,
      archived = input.archived ?? old.archived;
    if (!archived && (await activeNameTaken(tx, fresh.ownerId, name, id))) throw new ApiError(409, DUPLICATE);
    const { rows } = await tx.query<MemberArea>(
      `UPDATE "memberAreas" SET name=$1,archived=$2,version=version+1,"updatedAt"=$3 WHERE id=$4 AND "ownerId"=$5 AND version=$6 RETURNING ${areaColumns}`,
      [name, archived, new Date().toISOString(), id, fresh.ownerId, input.expectedVersion],
    );
    if (!rows.length) throw new ApiError(409, CHANGED);
    await recordSecurityEvent(tx, fresh, 'configuration_changed', `member_area:${id}`, {
      area: { before: { name: old.name, archived: old.archived }, after: { name, archived } },
    });
    return rows[0];
  });
}

/**
 * The area a person is being put in, read by the context's "ownerId" and share-locked until the write commits (it
 * cannot be archived meanwhile). An area of another workspace is the same «not here» as an unknown id: 400. An
 * archived area is refused unless the person is already in it.
 */
export async function lockMemberArea(
  tx: Pick<PoolClient, 'query'>,
  access: Pick<AccessContext, 'ownerId'>,
  areaId: string,
  currentAreaId: string | null,
): Promise<void> {
  const area = (
    await tx.query<{ id: string; archived: boolean }>(
      'SELECT id,archived FROM "memberAreas" WHERE id=$1 AND "ownerId"=$2 FOR SHARE',
      [areaId, access.ownerId],
    )
  ).rows[0];
  if (!area) throw new ApiError(400, 'Selecciona un área de este espacio.');
  if (area.archived && areaId !== currentAreaId)
    throw new ApiError(400, 'Esa área está archivada. Elige otra o reactívala en Ajustes › General.');
}
