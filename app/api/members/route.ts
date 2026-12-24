import { acquireTicketWorkLock } from '@/lib/work-lock';
import { lockAccess } from '@/lib/ticket-mutations';
import { ApiError, db, handle, json, parseBody, inviteMemberSchema } from '@/lib/server';
import {
  requireAccess,
  requireAdmin,
  staffMember,
  staffMemberColumns,
  validateMemberCompany,
  type MemberRecord,
} from '@/lib/access';
import { recordMemberAttributeChanges, resolveMemberAttributes } from '@/lib/members';
import { DEFAULT_MEMBER_ATTRIBUTES, nextMemberAttributes } from '@/lib/member-attributes-model';
import { prepareInvitation } from '@/lib/invitations';
import { notificationStatements, drainOutboxBestEffort } from '@/lib/mail';
import { after } from 'next/server';
import { assignInviteEquipment } from '@/lib/client-equipment';
import { clientInviteProblem } from '@/lib/client-equipment-model';
import { normalizeContactPhone } from '@/lib/contact-phone';
export async function POST(request: Request) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    const data = await parseBody(request, inviteMemberSchema);
    if (data.isTest && data.role !== 'client')
      throw new ApiError(400, 'Solo las cuentas cliente pueden marcarse como prueba.');
    if (data.role === 'admin' && access.role !== 'owner')
      throw new ApiError(403, 'Solo la persona propietaria puede invitar administradores.');
    const equipmentProblem = clientInviteProblem(data);
    if (equipmentProblem) throw new ApiError(400, equipmentProblem);
    const company = {
      role: data.role,
      customerCompanyId: data.customerCompanyId ?? null,
      companyAccess: data.companyAccess ?? ('own' as const),
    };
    await validateMemberCompany(access, company);
    // F1: category, job title and area, for user accounts only (400 for the team with a value, before any write).
    const attributeInput = { userTier: data.userTier, jobTitle: data.jobTitle, areaId: data.areaId };
    const attributeProblem = nextMemberAttributes(data.role, DEFAULT_MEMBER_ATTRIBUTES, attributeInput).problem;
    if (attributeProblem) throw new ApiError(400, attributeProblem);
    const database = db();
    const result = await database.transaction(async tx => {
      await acquireTicketWorkLock(tx, access.ownerId);
      const fresh = requireAdmin(await lockAccess(tx, access));
      if (data.role === 'admin' && fresh.role !== 'owner')
        throw new ApiError(403, 'Solo la persona propietaria puede invitar administradores.');
      await validateMemberCompany(fresh, company);
      if (
        (
          await tx.query('SELECT id FROM members WHERE "organizationId"=$1 AND email=$2', [
            fresh.organizationId,
            data.email,
          ])
        ).rows.length
      )
        throw new ApiError(409, 'Este correo ya tiene una cuenta o invitación. Gestiona su acceso desde la lista.');
      // The area is read by this workspace's ownerId and share-locked until the invitation commits.
      const attributes = await resolveMemberAttributes(tx, fresh, {
        role: data.role,
        current: DEFAULT_MEMBER_ATTRIBUTES,
        input: attributeInput,
      });
      const id = crypto.randomUUID(),
        now = new Date().toISOString(),
        invitation = await prepareInvitation(database, fresh.ownerId, id);
      const row = (
        await tx.query<MemberRecord & { userTier: string }>(
          `INSERT INTO members (id,"organizationId","ownerId","userId",email,name,role,status,"invitedBy","createdAt","updatedAt","customerCompanyId","companyAccess","isTest",phone,"userTier","jobTitle","areaId") VALUES($1,$2,$3,NULL,$4,$5,$6,'invited',$7,$8,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING ${staffMemberColumns}`,
          [
            id,
            fresh.organizationId,
            fresh.ownerId,
            data.email,
            data.name,
            data.role,
            fresh.member.id,
            now,
            company.customerCompanyId,
            company.companyAccess,
            data.isTest ?? false,
            // Unconfirmed until the person signs in and confirms it (phoneConfirmedAt stays null).
            data.role === 'client' ? normalizeContactPhone(data.phone) : null,
            attributes.userTier,
            attributes.jobTitle,
            attributes.areaId,
          ],
        )
      ).rows[0];
      await recordMemberAttributeChanges(tx, fresh, id, DEFAULT_MEMBER_ATTRIBUTES, attributes);
      const equipment =
        data.role === 'client' && data.equipment && company.customerCompanyId
          ? await assignInviteEquipment(tx, {
              ownerId: fresh.ownerId,
              companyId: company.customerCompanyId,
              memberId: id,
              actorMemberId: fresh.member.id,
              equipment: data.equipment,
              now,
            })
          : null;
      await database.execute(invitation.statement, tx);
      for (const statement of notificationStatements(database, {
        ownerId: fresh.ownerId,
        event: 'invitation',
        eventKey: `invitation:${crypto.randomUUID()}:${id}`,
        recipientMemberId: id,
        actionUrl: invitation.url,
        expiresAt: invitation.expiresAt,
      }))
        await database.execute(statement, tx);
      return {
        member: staffMember({ ...row, hasAccount: false }),
        invitationUrl: invitation.url,
        equipment: equipment && { id: equipment.id, assetTag: equipment.assetTag, created: equipment.created },
      };
    });
    after(async () => {
      await drainOutboxBestEffort(access.ownerId);
    });
    return json(result, 201);
  });
}
