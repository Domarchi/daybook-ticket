import { enqueueAutomationEvent, drainAutomationBestEffort } from '@/lib/automation';
import { CATEGORY_INSERT_COLUMNS, requestedCategoryValues, suggestedCategoryValues } from '@/lib/ticket-category';
import { prepareTicketOrganization, saveTicketOrganization } from '@/lib/work-organization';
import { getEvolutionFeatures, requireEvolutionFeature } from '@/lib/evolution-features';
import { ApiError, db, handle, json, parseBody, createTicketSchema, checkAssignment } from '@/lib/server';
import { linkTicketEquipment } from '@/lib/equipment-inventory';
import { startRequestedFulfillment } from '@/lib/fulfillment';
import { getSettingsInTransaction } from '@/lib/settings-transaction';
import { getEffectiveServicePolicy } from '@/lib/service-policies';
import { resolutionDeadline } from '@/lib/ticket-sla';
import { creationPriority } from '@/lib/ticket-priority';
import { lockTicketRequester, type TicketRequesterAccount } from '@/lib/ticket-requester';
import { chooseAutomaticAssignee } from '@/lib/automatic-assignment';
import { requireAccess } from '@/lib/access';
import { notificationStatements, drainOutboxBestEffort } from '@/lib/mail';
import {
  runOperation,
  presentTicketResult,
  storedTicketResult,
  eligibleRecipients,
  recordEvent,
  recordAutomaticAssignmentEvent,
  staffNotificationRecipients,
} from '@/lib/ticket-mutations';
import { linkReadyAttachments } from '@/lib/attachments';
import { after } from 'next/server';
import { processPushOutboxBestEffort } from '@/lib/push';
import { consumeRateLimit, RATE_RULES } from '@/lib/rate-limit';
/** The account the team names as requester: a client of this workspace (the read is by ownerId), not revoked. */
function enabledClient(row: TicketRequesterAccount | null): TicketRequesterAccount {
  if (!row || row.role !== 'client' || row.status === 'revoked')
    throw new ApiError(400, 'Selecciona una cuenta de cliente habilitada.');
  return row;
}
export async function POST(request: Request) {
  return handle(async () => {
    const access = await requireAccess(request);
    await consumeRateLimit(access, RATE_RULES.ticketCreate);
    const data = await parseBody(request, createTicketSchema);
    const organizationEnabled = (await getEvolutionFeatures(access.ownerId)).features.organization;
    if (data.requestTypeId !== undefined || data.fieldValues !== undefined)
      await requireEvolutionFeature(access, 'organization');
    const result = await runOperation(
      access,
      data.operationId,
      'ticket',
      data,
      async (tx, fresh) => {
        const settings = await getSettingsInTransaction(tx, access.ownerId);
        checkAssignment(data, settings);
        const client = fresh.role === 'client';
        if (
          client &&
          (data.assigneeMemberId ||
            data.assignee ||
            (data.requesterMemberId && data.requesterMemberId !== fresh.member.id))
        )
          throw new ApiError(403, 'Solo puedes crear tickets para tu propia cuenta.');
        // F2: the requester (the client themself, or the account the team names) is read ONCE, locked FOR SHARE in this
        // workspace, so the category the priority is derived from cannot change before this ticket commits; the
        // account checked below and the snapshot saved on the ticket come from that same read (F2 r2, m-7). A client's
        // own row is already locked by lockAccess, so this lock adds no wait.
        const locked = await lockTicketRequester(tx, access.ownerId, client ? fresh.member.id : data.requesterMemberId);
        let requesterIsTest = client && Boolean(fresh.member.isTest);
        let requester = {
          requesterMemberId: client ? fresh.member.id : (null as string | null),
          requesterName: client ? fresh.member.name : data.requesterName || '',
          requesterEmail: client ? fresh.member.email : data.requesterEmail || '',
          customerCompanyId: client ? fresh.member.customerCompanyId : (null as string | null),
        };
        if (!client && data.requesterMemberId) {
          const row = enabledClient(locked.member);
          requesterIsTest = Boolean(row.isTest);
          requester = {
            requesterMemberId: row.id,
            requesterName: row.name,
            requesterEmail: row.email,
            customerCompanyId: row.customerCompanyId,
          };
        }
        if (!requester.requesterName || !requester.requesterEmail)
          throw new ApiError(400, 'Selecciona un cliente o completa su nombre y correo.');
        const organization = organizationEnabled
          ? await prepareTicketOrganization(tx, fresh, {
              customerCompanyId: requester.customerCompanyId,
              requestTypeId: data.requestTypeId,
              fieldValues: data.fieldValues,
            })
          : null;
        let assigneeMemberId: string | null = null,
          assignee = '';
        if (!client && data.assigneeMemberId) {
          const { rows } = await tx.query(
            "SELECT id,name FROM members WHERE id=$1 AND \"ownerId\"=$2 AND status='active' AND role IN ('owner','admin','agent')",
            [data.assigneeMemberId, access.ownerId],
          );
          if (!rows[0]) throw new ApiError(400, 'Selecciona una cuenta activa del equipo.');
          assigneeMemberId = rows[0].id;
          assignee = rows[0].name;
        } else if (!client && data.assignee) throw new ApiError(400, 'Selecciona una cuenta por su identificador.');
        const now = new Date().toISOString();
        const automatic =
          !assigneeMemberId && (client || data.assigneeMemberId === undefined)
            ? await chooseAutomaticAssignee(
                tx,
                access.ownerId,
                { customerCompanyId: requester.customerCompanyId, department: data.department },
                now,
              )
            : null;
        if (automatic) {
          assigneeMemberId = automatic.id;
          assignee = automatic.name;
        }
        const policy = await getEffectiveServicePolicy(
          tx,
          access.ownerId,
          requester.customerCompanyId,
          settings.slaHours,
        );
        // F2: the priority comes from the requester's category, read from their locked row in this workspace (above). A
        // client never chooses it; the team may (manual). The SLA (and the policy snapshot) follows the saved value.
        const snapshot = locked.snapshot;
        const { priority, prioritySource } = creationPriority(fresh.role, data.priority, snapshot.requesterTier);
        const dueAt = resolutionDeadline(now, priority, policy);
        const { rows } = await tx.query(
          `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail","requesterMemberId","customerCompanyId",department,assignee,"assigneeMemberId",status,priority,"createdAt","updatedAt","dueAt","slaPolicySnapshot","slaStartedAt","prioritySource","requesterTier","requesterJobTitle","requesterAreaId","requesterAreaName",${CATEGORY_INSERT_COLUMNS}) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'open',$11,$12,$12,$13,$14,$12,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING *`,
          [
            access.ownerId,
            data.operationId,
            data.subject,
            requester.requesterName,
            requester.requesterEmail,
            requester.requesterMemberId,
            requester.customerCompanyId,
            data.department,
            assignee,
            assigneeMemberId,
            priority,
            now,
            dueAt,
            JSON.stringify(policy),
            prioritySource,
            snapshot.requesterTier,
            snapshot.requesterJobTitle,
            snapshot.requesterAreaId,
            snapshot.requesterAreaName,
            ...(data.requirement
              ? requestedCategoryValues(data.requirement)
              : suggestedCategoryValues({ subject: data.subject, body: data.body })),
          ],
        );
        const ticket = rows[0];
        if (data.assetId)
          await linkTicketEquipment(tx, fresh, {
            ticketId: ticket.id,
            assetId: data.assetId,
            requesterMemberId: requester.requesterMemberId,
            now,
          });
        if (data.requirement) await startRequestedFulfillment(tx, fresh, ticket.id, now);
        if (organization) await saveTicketOrganization(tx, fresh, ticket.id, organization);
        if (requesterIsTest) {
          await tx.query('UPDATE tickets SET "isTest"=true WHERE id=$1 AND "ownerId"=$2', [ticket.id, access.ownerId]);
          ticket.isTest = true;
        }
        const message = await tx.query(
          'INSERT INTO messages ("ownerId","ticketId",author,"authorMemberId","authorRole",body,kind,"createdAt","bodyFormat") VALUES ($1,$2,$3,$4,$5,$6,\'request\',$7,$8) RETURNING id',
          [
            access.ownerId,
            ticket.id,
            fresh.member.name,
            fresh.member.id,
            fresh.role,
            data.body,
            now,
            data.bodyFormat || 'plain',
          ],
        );
        await linkReadyAttachments(tx, fresh, {
          ids: data.attachmentIds,
          draftId: data.draftId || data.operationId,
          kind: 'request',
          ticketId: ticket.id,
          messageId: message.rows[0].id,
        });
        await recordEvent(tx, fresh, ticket.id, 'created', null, 'open');
        if (automatic) await recordAutomaticAssignmentEvent(tx, access.ownerId, ticket.id, automatic);
        const recipients = await eligibleRecipients(
          tx,
          fresh,
          ticket,
          await staffNotificationRecipients(tx, fresh, assigneeMemberId, settings),
        );
        for (const recipientMemberId of recipients)
          for (const stmt of notificationStatements(db(), {
            ownerId: access.ownerId,
            event: 'ticket_created',
            eventKey: `ticket:${data.operationId}:${recipientMemberId}`,
            recipientMemberId,
            ticketId: ticket.id,
          }))
            await db().execute(stmt, tx);
        await enqueueAutomationEvent(tx, fresh, ticket.id, `ticket:${data.operationId}`, 'ticket_created');
        return { ticket };
      },
      // F2: an allowlist by the role re-read in the transaction (lib/server.ts ticketKeysFor): a client gets the same
      // columns as any ticket read (never the source nor the requester snapshot), an agent never the category.
      presentTicketResult,
      // F2 r2 (I-2): operations keeps the projected row without the requester snapshot; a replay reads it from tickets.
      storedTicketResult,
    );
    after(async () => {
      await Promise.allSettled([
        processPushOutboxBestEffort(access.ownerId),
        drainOutboxBestEffort(access.ownerId),
        drainAutomationBestEffort(access.ownerId),
      ]);
    });
    // F1/F2: already an allowlist (presentTicketResult above). The policy snapshot, the creation key, the ownerId and any
    // column a later phase adds stay internal.
    return json({ ticket: result.ticket }, 201);
  });
}
