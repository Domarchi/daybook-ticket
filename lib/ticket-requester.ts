import type { PoolClient } from 'pg';
import { NO_REQUESTER_SNAPSHOT, requesterSnapshotOf, type RequesterSnapshot } from './ticket-priority';

/**
 * F2: the requester's category, job title and area as they are right now, read from their member row locked FOR SHARE
 * inside the ticket's transaction (after the ticket work lock, the order every ticket writer and the member PATCH use),
 * and always within this workspace (ownerId): a member id of another workspace reads as «no requester». The area name
 * is copied from this workspace's catalog, so the snapshot keeps it even after the area is renamed or archived.
 */
export async function lockRequesterSnapshot(
  tx: Pick<PoolClient, 'query'>,
  ownerId: string,
  memberId: string | null | undefined,
): Promise<RequesterSnapshot> {
  if (!memberId) return { ...NO_REQUESTER_SNAPSHOT };
  const { rows } = await tx.query(
    `SELECT m.role,m."userTier",m."jobTitle",m."areaId",a.name AS "areaName" FROM members m
    LEFT JOIN "memberAreas" a ON a.id=m."areaId" AND a."ownerId"=m."ownerId"
    WHERE m.id=$1 AND m."ownerId"=$2 FOR SHARE OF m`,
    [memberId, ownerId],
  );
  return requesterSnapshotOf(rows[0]);
}
