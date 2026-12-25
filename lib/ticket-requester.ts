import type { PoolClient } from 'pg';
import { NO_REQUESTER_SNAPSHOT, requesterSnapshotOf, type RequesterSnapshot } from './ticket-priority';

/** The requester account a new ticket names: what the creation copies onto the ticket and checks before it. */
export type TicketRequesterAccount = {
  id: string;
  name: string;
  email: string;
  customerCompanyId: string | null;
  isTest: boolean | null;
  role: string;
  status: string;
};

/**
 * F2: the requester's account and their category, job title and area as they are right now, in ONE read of their member
 * row locked FOR SHARE inside the ticket's transaction (after the ticket work lock, the order every ticket writer and
 * the member PATCH use), and always within this workspace (ownerId): a member id of another workspace reads as «no
 * requester». The area name is copied from this workspace's catalog, so the snapshot keeps it even after the area is
 * renamed or archived. F2 r2 (m-7): the creation reads the requester only here; the caller checks the account (role,
 * status) and the snapshot is empty for any row that is not a client's.
 */
export async function lockTicketRequester(
  tx: Pick<PoolClient, 'query'>,
  ownerId: string,
  memberId: string | null | undefined,
): Promise<{ member: TicketRequesterAccount | null; snapshot: RequesterSnapshot }> {
  if (!memberId) return { member: null, snapshot: { ...NO_REQUESTER_SNAPSHOT } };
  const { rows } = await tx.query(
    `SELECT m.id,m.name,m.email,m."customerCompanyId",m."isTest",m.role,m.status,m."userTier",m."jobTitle",m."areaId",a.name AS "areaName" FROM members m
    LEFT JOIN "memberAreas" a ON a.id=m."areaId" AND a."ownerId"=m."ownerId"
    WHERE m.id=$1 AND m."ownerId"=$2 FOR SHARE OF m`,
    [memberId, ownerId],
  );
  const row = rows[0];
  if (!row) return { member: null, snapshot: { ...NO_REQUESTER_SNAPSHOT } };
  const { id, name, email, customerCompanyId, isTest, role, status } = row;
  return {
    member: { id, name, email, customerCompanyId, isTest, role, status },
    snapshot: requesterSnapshotOf(row),
  };
}

/** The requester snapshot alone (lockTicketRequester), for the PATCH and the inbound mail. */
export async function lockRequesterSnapshot(
  tx: Pick<PoolClient, 'query'>,
  ownerId: string,
  memberId: string | null | undefined,
): Promise<RequesterSnapshot> {
  return (await lockTicketRequester(tx, ownerId, memberId)).snapshot;
}
