/**
 * F1 — changes to a person and the team's list of people, with the category (userTier), job title and area of a user
 * account. Only an administrator (owner or admin) sets them and only on role 'client'; every change is audited in
 * securityAudit.detailJson (category and area with the old and the new value, the job title only as «changed», since the
 * table is immutable and the title is personal data that erasure must remove). The category reaches only the administration: an owner's or
 * an admin's answers use staffMember, an agent's and a client's use publicMember (lib/access.ts).
 */
import type { PoolClient } from 'pg';
import {
  checkMemberChange,
  memberColumns,
  publicMember,
  requireAdmin,
  staffMember,
  staffMemberColumns,
  validateMemberCompany,
  type AccessContext,
  type MemberRecord,
} from './access';
import { lockMemberArea } from './member-areas';
import {
  attributeAuditDetail,
  attributeChanges,
  canSetUserTier,
  memberAttributesOf,
  nextMemberAttributes,
  type MemberAttributes,
  type MemberAttributesInput,
} from './member-attributes-model';
import { recordSecurityEvent } from './security';
import { ApiError, db, type patchMemberSchema } from './server';
import { lockAccess } from './ticket-mutations';
import type { Member, StaffMember } from './types';
import { acquireTicketWorkLock } from './work-lock';
import type { Database } from '../db/database';
import type { z } from 'zod';

/** Explicit columns for the team's answers: never a wildcard, so a new column of members is never answered by accident. */
const staffRecordColumns = `${staffMemberColumns}, "organizationId", "ownerId", "userId"`;
type StaffRecord = MemberRecord & { userTier: string };

/**
 * The attributes a person ends up with, checked: an administrator only (403 otherwise), user accounts only (400 for
 * the team with a value), and an area of this workspace (read by ownerId and share-locked until the write commits).
 */
export async function resolveMemberAttributes(
  tx: Pick<PoolClient, 'query'>,
  access: AccessContext,
  change: { role: string; current: MemberAttributes; input: MemberAttributesInput },
): Promise<MemberAttributes> {
  requireAdmin(access);
  const { attributes, problem } = nextMemberAttributes(change.role, change.current, change.input);
  if (problem) throw new ApiError(400, problem);
  if (attributes.areaId) await lockMemberArea(tx, access, attributes.areaId, change.current.areaId);
  return attributes;
}

/**
 * One audit row with each attribute that changed (attributeAuditDetail: the job title only as «changed», never its
 * text); nothing when nothing changed. Invitation, CSV import and approved access request.
 */
export async function recordMemberAttributeChanges(
  tx: Pick<PoolClient, 'query'>,
  access: AccessContext,
  memberId: string,
  before: MemberAttributes,
  after: MemberAttributes,
): Promise<void> {
  const detail = attributeAuditDetail(attributeChanges(before, after));
  if (detail) await recordSecurityEvent(tx, access, 'member_permissions_changed', memberId, detail);
}

type MemberPatch = z.output<typeof patchMemberSchema>;

/** PATCH /api/members/[id]: role, state, company, test mark and (F1) the attributes of a user account. */
export async function updateMember(
  access: AccessContext,
  id: string,
  data: MemberPatch,
  database: Database = db(),
): Promise<{ member: StaffMember }> {
  requireAdmin(access);
  return database.transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = requireAdmin(await lockAccess(tx, access));
    const member = (
      await tx.query<StaffRecord>(
        `SELECT ${staffRecordColumns} FROM members WHERE id=$1 AND "organizationId"=$2 AND "ownerId"=$3 FOR UPDATE`,
        [id, fresh.organizationId, fresh.ownerId],
      )
    ).rows[0];
    // A person of another workspace answers exactly as one that does not exist.
    if (!member) throw new ApiError(404, 'Esta cuenta no está disponible.');
    checkMemberChange(fresh, member, data);
    const { userTier, jobTitle, areaId, ...permissions } = data;
    const role = permissions.role ?? member.role;
    if ((permissions.isTest ?? member.isTest) && role !== 'client')
      throw new ApiError(400, 'Quita la marca de prueba antes de convertir esta cuenta en equipo.');
    const customerCompanyId =
      permissions.customerCompanyId !== undefined
        ? permissions.customerCompanyId
        : role === 'client'
          ? member.customerCompanyId
          : null;
    const companyChanged = customerCompanyId !== member.customerCompanyId;
    const companyAccess =
      permissions.companyAccess ??
      (role !== 'client' || !customerCompanyId || companyChanged ? 'own' : member.companyAccess);
    await validateMemberCompany(fresh, { role, customerCompanyId, companyAccess });
    const before = memberAttributesOf(member);
    const after = await resolveMemberAttributes(tx, fresh, {
      role,
      current: before,
      input: { userTier, jobTitle, areaId },
    });
    const changed = attributeChanges(before, after);
    const changes: Record<string, string | boolean | null> = {
      ...permissions,
      ...(customerCompanyId !== member.customerCompanyId ? { customerCompanyId } : {}),
      ...(companyAccess !== member.companyAccess ? { companyAccess } : {}),
      ...Object.fromEntries(changed.map(change => [change.field, change.after])),
      updatedAt: new Date().toISOString(),
    };
    const keys = Object.keys(changes);
    const updated = await tx.query<StaffRecord>(
      `UPDATE members SET ${keys.map((key, index) => `"${key}"=$${index + 1}`).join(',')} WHERE id=$${keys.length + 1} AND "organizationId"=$${keys.length + 2} AND "ownerId"=$${keys.length + 3} RETURNING ${staffRecordColumns}`,
      [...Object.values(changes), id, fresh.organizationId, fresh.ownerId],
    );
    if (permissions.status === 'revoked') {
      await tx.query('DELETE FROM invitations WHERE "memberId"=$1 AND "ownerId"=$2', [id, fresh.ownerId]);
      await tx.query(
        `UPDATE "mailOutbox" SET status='cancelled',"updatedAt"=$1,"nextAttemptAt"=NULL WHERE "ownerId"=$2 AND "recipientMemberId"=$3 AND status IN ('queued','awaiting_configuration')`,
        [changes.updatedAt, fresh.ownerId, id],
      );
    }
    const detail = attributeAuditDetail(changed);
    await recordSecurityEvent(tx, fresh, 'member_permissions_changed', id, detail);
    return { member: staffMember(updated.rows[0]) };
  });
}

/**
 * The people of /api/workspace. A client receives none (as before F1). The team receives every person of this
 * workspace; the category only the administration (owner or admin, through staffMember): an agent's rows are
 * publicMember and its SQL does not read "userTier" (m-5, until an agent screen needs it).
 */
export async function listWorkspaceMembers(
  access: AccessContext,
  database: Database = db(),
): Promise<StaffMember[] | Member[]> {
  if (!['owner', 'admin', 'agent'].includes(access.role)) return [];
  const administration = canSetUserTier(access.role);
  const rows = (
    await database
      .prepare(
        // The pending invitation's expiry tells the admin which links still work (Fase 7).
        `SELECT ${administration ? staffMemberColumns : memberColumns},
                (SELECT i."expiresAt" FROM invitations i
                  WHERE i."memberId" = members.id AND i."ownerId" = members."ownerId" AND i."acceptedAt" IS NULL)
                  AS "invitationExpiresAt"
           FROM members WHERE "ownerId" = $1 ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'agent' THEN 2 ELSE 3 END, name`,
      )
      .bind(access.ownerId)
      .all<StaffRecord>()
  ).results;
  // publicMember is an allowlist: even a row that carried the category would not hand it to an agent.
  return administration ? rows.map(staffMember) : rows.map(row => publicMember(row));
}
