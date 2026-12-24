import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { publicMember, requireAdmin, type AccessContext, type MemberRecord } from './access';
import { generateIntakeKey } from './access-request-keys';
import {
  DECIDABLE_STATUSES,
  PULL_MAX,
  approvalProblem,
  decideIntake,
  invitationMessage,
  matchCompany,
  normalizePhone,
  normalizeWorkType,
  type AccessRequestStatus,
  type IntakeMode,
  type IntakeSubmission,
} from './access-request-model';
import { normalizeContactPhone } from './contact-phone';
import { prepareInvitation } from './invitations';
import { DEFAULT_MEMBER_ATTRIBUTES, prefilledJobTitle } from './member-attributes-model';
import { recordMemberAttributeChanges } from './members';
import { recordSecurityEvent } from './security';
import { ApiError, db } from './server';
import { lockAccess } from './ticket-mutations';
import { acquireTicketWorkLock } from './work-lock';

/**
 * Registration by form, database side (migration 0020; rules in lib/access-request-model.ts).
 * Answers only wait here; an administrator decides who goes to Ticket. Invitations are created like the CSV import:
 * one client member, no equipment and no mail queued. The form script's calls run with the authority of the
 * administrator who last configured the form; if that person no longer administers the workspace, the script gets
 * 503 until another administrator configures it again.
 */

export interface FormIntake {
  ownerId: string;
  organizationId: string;
  mode: IntakeMode;
  connectedBy: string | null;
}
export interface AccessRequestRow {
  id: string;
  source: string;
  name: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  workType: 'office' | 'field' | null;
  companyName: string | null;
  companyId: string | null;
  status: AccessRequestStatus;
  memberId: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  createdAt: string;
}
export interface IntakeResult {
  status: AccessRequestStatus;
  duplicate: boolean;
}
export interface PulledInvitation {
  responseId: string;
  name: string;
  email: string;
  url: string;
  expiresAt: string;
}

const REQUEST_COLUMNS = `r.id, r.source, r.name, r.email, r.phone, r."jobTitle", r."workType", r."companyName", r."companyId",
  r.status, r."memberId", r."submittedAt", r."decidedAt", d.name AS "decidedByName", r."createdAt"`;

export async function findIntakeByKeyHash(keyHash: string): Promise<FormIntake | null> {
  return (
    (await db()
      .prepare(`SELECT "ownerId", "organizationId", mode, "connectedBy" FROM "accessRequestIntake" WHERE "keyHash"=$1`)
      .bind(keyHash)
      .first<FormIntake>()) ?? null
  );
}

/** The administrator whose authority the form script uses, re-read and locked inside the transaction. */
async function connectorAccess(tx: PoolClient, intake: FormIntake): Promise<AccessContext> {
  if (!intake.connectedBy) throw new ApiError(503, 'El registro por formulario no tiene un administrador a cargo.');
  const source = (
    await tx.query<MemberRecord>(
      `SELECT m.*, true AS "hasAccount" FROM members m WHERE m.id=$1 AND m."ownerId"=$2 AND m."organizationId"=$3
        AND m.status='active' AND m.role IN ('owner','admin') AND m."userId" IS NOT NULL`,
      [intake.connectedBy, intake.ownerId, intake.organizationId],
    )
  ).rows[0];
  if (!source)
    throw new ApiError(
      503,
      'Quien configuró el registro por formulario ya no administra este espacio. Vuelve a configurarlo.',
    );
  const access: AccessContext = {
    ownerId: source.ownerId,
    organizationId: source.organizationId,
    userId: source.userId!,
    role: source.role,
    member: publicMember(source),
  };
  return requireAdmin(await lockAccess(tx, access));
}

export async function createClientInvitation(
  tx: PoolClient,
  access: AccessContext,
  input: {
    name: string;
    email: string;
    phone: string | null;
    companyId: string;
    invitedBy: string;
    now: string;
    /** F1: the job title the person wrote in the form (prefilledJobTitle); the administrator can change it later. */
    jobTitle: string | null;
  },
) {
  const memberId = randomUUID(),
    database = db(),
    invitation = await prepareInvitation(database, access.ownerId, memberId);
  await tx.query(
    `INSERT INTO members (id,"organizationId","ownerId","userId",email,name,role,status,"invitedBy","createdAt","updatedAt","customerCompanyId","companyAccess","isTest",phone,"jobTitle")
     VALUES ($1,$2,$3,NULL,$4,$5,'client','invited',$6,$7,$7,$8,'own',false,$9,$10)`,
    [
      memberId,
      access.organizationId,
      access.ownerId,
      input.email,
      input.name,
      input.invitedBy,
      input.now,
      input.companyId,
      // The form's mobile, when it is a valid Chilean one; the person still confirms it once at sign-in.
      normalizeContactPhone(input.phone),
      input.jobTitle,
    ],
  );
  // F1: the pre-filled job title is a change of a user attribute, audited like any other.
  if (input.jobTitle)
    await recordMemberAttributeChanges(tx, access, memberId, DEFAULT_MEMBER_ATTRIBUTES, {
      ...DEFAULT_MEMBER_ATTRIBUTES,
      jobTitle: input.jobTitle,
    });
  await database.execute(invitation.statement, tx);
  return { memberId, url: invitation.url, expiresAt: invitation.expiresAt };
}

async function memberExists(tx: PoolClient, access: AccessContext, email: string) {
  return (
    (
      await tx.query('SELECT 1 FROM members WHERE "organizationId"=$1 AND "ownerId"=$2 AND email=$3 LIMIT 1', [
        access.organizationId,
        access.ownerId,
        email,
      ])
    ).rowCount! > 0
  );
}

async function companyExists(tx: PoolClient, access: AccessContext, companyId: string) {
  return (
    (
      await tx.query('SELECT 1 FROM "customerCompanies" WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3', [
        companyId,
        access.ownerId,
        access.organizationId,
      ])
    ).rowCount! > 0
  );
}

/** One answer from the form, kept for the administrator. A repeated answer (same response ID) is not stored twice. */
export async function receiveFormAnswer(
  intake: FormIntake,
  submission: IntakeSubmission,
  now = new Date(),
): Promise<IntakeResult> {
  if (intake.mode !== 'on') throw new ApiError(503, 'El registro por formulario está apagado.');
  return db().transaction(async tx => {
    await acquireTicketWorkLock(tx, intake.ownerId);
    const access = await connectorAccess(tx, intake);
    const previous = (
      await tx.query<{ status: AccessRequestStatus }>(
        `SELECT status FROM "accessRequests" WHERE "ownerId"=$1 AND source=$2 AND "externalId"=$3`,
        [access.ownerId, submission.source, submission.responseId],
      )
    ).rows[0];
    if (previous) return { status: previous.status, duplicate: true };
    const companies = (
      await tx.query<{ id: string; name: string }>(
        'SELECT id, name FROM "customerCompanies" WHERE "ownerId"=$1 AND "organizationId"=$2 ORDER BY "createdAt", id',
        [access.ownerId, access.organizationId],
      )
    ).rows;
    const status = decideIntake({
      existingMember: submission.email ? await memberExists(tx, access, submission.email) : false,
    });
    const stamp = now.toISOString();
    await tx.query(
      `INSERT INTO "accessRequests" (id,"ownerId","organizationId",source,"externalId",name,email,phone,"jobTitle","workType","companyName","companyId",
         status,"memberId","submittedAt","decidedBy","decidedAt",version,"createdAt","updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NULL,$14,NULL,NULL,0,$15,$15)`,
      [
        randomUUID(),
        access.ownerId,
        access.organizationId,
        submission.source,
        submission.responseId,
        submission.name,
        submission.email,
        normalizePhone(submission.phone),
        submission.jobTitle,
        normalizeWorkType(submission.workType),
        submission.company,
        matchCompany(companies, submission.company)?.id ?? null,
        status,
        submission.submittedAt ?? null,
        stamp,
      ],
    );
    return { status, duplicate: false };
  });
}

/**
 * The form script picks up approved answers: each gets its invitation now and the link goes back to the script, which
 * writes to the person. The link is not stored; if the script cannot write, the administrator renews it.
 */
export async function pullApprovedInvitations(
  intake: FormIntake,
  max: number,
  now = new Date(),
): Promise<{ invitations: PulledInvitation[]; remaining: number }> {
  if (intake.mode !== 'on') throw new ApiError(503, 'El registro por formulario está apagado.');
  return db().transaction(async tx => {
    await acquireTicketWorkLock(tx, intake.ownerId);
    const access = await connectorAccess(tx, intake);
    const stamp = now.toISOString();
    const rows = (
      await tx.query<{
        id: string;
        externalId: string;
        name: string;
        email: string;
        phone: string | null;
        companyId: string;
        decidedBy: string;
        jobTitle: string | null;
      }>(
        `SELECT id, "externalId", name, email, phone, "companyId", "decidedBy", "jobTitle" FROM "accessRequests"
         WHERE "ownerId"=$1 AND "organizationId"=$2 AND status='approved' ORDER BY "decidedAt", id LIMIT $3 FOR UPDATE`,
        [access.ownerId, access.organizationId, Math.min(Math.max(1, max), PULL_MAX)],
      )
    ).rows;
    const invitations: PulledInvitation[] = [];
    for (const row of rows) {
      const ready = row.email && row.companyId && (await companyExists(tx, access, row.companyId));
      if (!ready) {
        await tx.query(
          `UPDATE "accessRequests" SET status='pending', version=version+1, "updatedAt"=$2 WHERE id=$1 AND "ownerId"=$3`,
          [row.id, stamp, access.ownerId],
        );
        continue;
      }
      if (await memberExists(tx, access, row.email)) {
        await tx.query(
          `UPDATE "accessRequests" SET status='already_member', version=version+1, "updatedAt"=$2 WHERE id=$1 AND "ownerId"=$3`,
          [row.id, stamp, access.ownerId],
        );
        continue;
      }
      const invitation = await createClientInvitation(tx, access, {
        name: row.name,
        email: row.email,
        phone: row.phone,
        companyId: row.companyId,
        invitedBy: row.decidedBy || access.member.id,
        now: stamp,
        jobTitle: prefilledJobTitle(row.jobTitle),
      });
      await tx.query(
        `UPDATE "accessRequests" SET status='invited', "memberId"=$2, version=version+1, "updatedAt"=$3 WHERE id=$1 AND "ownerId"=$4`,
        [row.id, invitation.memberId, stamp, access.ownerId],
      );
      invitations.push({
        responseId: row.externalId,
        name: row.name,
        email: row.email,
        url: invitation.url,
        expiresAt: invitation.expiresAt,
      });
    }
    const remaining = Number(
      (
        await tx.query<{ count: string }>(
          `SELECT count(*) AS count FROM "accessRequests" WHERE "ownerId"=$1 AND "organizationId"=$2 AND status='approved'`,
          [access.ownerId, access.organizationId],
        )
      ).rows[0]?.count ?? 0,
    );
    return { invitations, remaining };
  });
}

export interface IntakeOverview {
  mode: IntakeMode;
  connected: boolean;
  keyHint: string | null;
  keyCreatedAt: string | null;
  connectedByName: string | null;
}
export async function readAccessRequests(
  access: AccessContext,
): Promise<{ intake: IntakeOverview; requests: AccessRequestRow[] }> {
  requireAdmin(access);
  const database = db();
  const intake = await database
    .prepare(
      `SELECT i.mode, i."keyHint", i."keyCreatedAt", m.name AS "connectedByName"
       FROM "accessRequestIntake" i LEFT JOIN members m ON m.id=i."connectedBy" WHERE i."ownerId"=$1 AND i."organizationId"=$2`,
    )
    .bind(access.ownerId, access.organizationId)
    .first<Omit<IntakeOverview, 'connected'>>();
  const { results } = await database
    .prepare(
      `SELECT ${REQUEST_COLUMNS} FROM "accessRequests" r LEFT JOIN members d ON d.id=r."decidedBy"
       WHERE r."ownerId"=$1 AND r."organizationId"=$2 ORDER BY r."createdAt" DESC, r.id LIMIT 1000`,
    )
    .bind(access.ownerId, access.organizationId)
    .all<AccessRequestRow>();
  return {
    intake: {
      mode: intake?.mode ?? 'off',
      connected: Boolean(intake?.keyHint),
      keyHint: intake?.keyHint ?? null,
      keyCreatedAt: intake?.keyCreatedAt ?? null,
      connectedByName: intake?.connectedByName ?? null,
    },
    requests: results ?? [],
  };
}

/** Turns receiving answers on or off, and optionally replaces the form key (returned once). */
export async function configureFormIntake(
  access: AccessContext,
  input: { mode?: IntakeMode; rotateKey?: boolean },
): Promise<{ key: string | null }> {
  requireAdmin(access);
  return db().transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = requireAdmin(await lockAccess(tx, access));
    const now = new Date().toISOString();
    const next = input.rotateKey ? generateIntakeKey() : null;
    await tx.query(
      `INSERT INTO "accessRequestIntake" ("ownerId","organizationId",mode,"keyHash","keyHint","keyCreatedAt","connectedBy","createdAt","updatedAt")
       VALUES ($1,$2,COALESCE($3,'off'),$4,$5,$6,$7,$8,$8)
       ON CONFLICT ("ownerId") DO UPDATE SET
         mode=COALESCE($3,"accessRequestIntake".mode),
         "keyHash"=COALESCE($4,"accessRequestIntake"."keyHash"),
         "keyHint"=COALESCE($5,"accessRequestIntake"."keyHint"),
         "keyCreatedAt"=COALESCE($6,"accessRequestIntake"."keyCreatedAt"),
         "connectedBy"=$7, "updatedAt"=$8`,
      [
        fresh.ownerId,
        fresh.organizationId,
        input.mode ?? null,
        next?.hash ?? null,
        next?.hint ?? null,
        next ? now : null,
        fresh.member.id,
        now,
      ],
    );
    await recordSecurityEvent(tx, fresh, 'configuration_changed', 'form_intake');
    return { key: next?.key ?? null };
  });
}

export interface DecisionItem {
  id: string;
  companyId: string | null;
  email: string | null;
}
export interface DecisionResult {
  approved: number;
  notTicket: number;
  alreadyMember: number;
  /** Only when one answer without a form email was invited with an email typed by the administrator. */
  invitation: {
    name: string;
    email: string;
    phone: string | null;
    url: string;
    expiresAt: string;
    message: string;
  } | null;
}

/**
 * The administrator's decision. «ticket» approves: with the email from the form, the form script writes to the person
 * on its next pickup; with an email typed here (someone who left none), the invitation is created at once so the
 * link can go by WhatsApp. «not_ticket» keeps the answer out of Ticket (it can be changed later).
 */
export async function decideAccessRequests(
  access: AccessContext,
  input: { decision: 'ticket' | 'not_ticket'; items: DecisionItem[] },
): Promise<DecisionResult> {
  requireAdmin(access);
  if (input.items.some(item => item.email) && input.items.length !== 1)
    throw new ApiError(400, 'Escribe un correo de a una persona por vez.');
  const siteUrl = process.env.DAYBOOK_SITE_URL ?? '';
  return db().transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = requireAdmin(await lockAccess(tx, access));
    const now = new Date().toISOString();
    const result: DecisionResult = { approved: 0, notTicket: 0, alreadyMember: 0, invitation: null };
    for (const item of input.items) {
      const row = (
        await tx.query<{
          id: string;
          status: AccessRequestStatus;
          name: string;
          email: string | null;
          phone: string | null;
          companyId: string | null;
          jobTitle: string | null;
        }>(
          `SELECT id, status, name, email, phone, "companyId", "jobTitle" FROM "accessRequests" WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3 FOR UPDATE`,
          [item.id, fresh.ownerId, fresh.organizationId],
        )
      ).rows[0];
      if (!row) throw new ApiError(404, 'Una de las solicitudes ya no existe. Actualiza la lista.');
      if (!DECIDABLE_STATUSES.includes(row.status))
        throw new ApiError(409, `La solicitud de ${row.name} ya se resolvió. Actualiza la lista.`);
      if (input.decision === 'not_ticket') {
        await tx.query(
          `UPDATE "accessRequests" SET status='not_ticket', "decidedBy"=$2, "decidedAt"=$3, version=version+1, "updatedAt"=$3 WHERE id=$1 AND "ownerId"=$4`,
          [row.id, fresh.member.id, now, fresh.ownerId],
        );
        result.notTicket++;
        continue;
      }
      const typedEmail = row.email ? null : item.email;
      const email = row.email ?? typedEmail;
      const companyId = item.companyId ?? row.companyId;
      const problem = approvalProblem({ email, companyId });
      if (problem) throw new ApiError(400, `${row.name}: ${problem}`);
      if (!(await companyExists(tx, fresh, companyId!)))
        throw new ApiError(400, 'La empresa elegida no existe en este espacio.');
      if (await memberExists(tx, fresh, email!)) {
        if (typedEmail) throw new ApiError(409, 'Ya existe una cuenta con ese correo en este espacio.');
        await tx.query(
          `UPDATE "accessRequests" SET status='already_member', "decidedBy"=$2, "decidedAt"=$3, version=version+1, "updatedAt"=$3 WHERE id=$1 AND "ownerId"=$4`,
          [row.id, fresh.member.id, now, fresh.ownerId],
        );
        result.alreadyMember++;
        continue;
      }
      if (typedEmail) {
        const invitation = await createClientInvitation(tx, fresh, {
          name: row.name,
          email: typedEmail,
          phone: row.phone,
          companyId: companyId!,
          invitedBy: fresh.member.id,
          now,
          jobTitle: prefilledJobTitle(row.jobTitle),
        });
        await tx.query(
          `UPDATE "accessRequests" SET status='invited', email=$2, "companyId"=$3, "memberId"=$4, "decidedBy"=$5, "decidedAt"=$6,
             version=version+1, "updatedAt"=$6 WHERE id=$1 AND "ownerId"=$7`,
          [row.id, typedEmail, companyId, invitation.memberId, fresh.member.id, now, fresh.ownerId],
        );
        result.invitation = {
          name: row.name,
          email: typedEmail,
          phone: row.phone,
          url: invitation.url,
          expiresAt: invitation.expiresAt,
          message: invitationMessage({ name: row.name, url: invitation.url, expiresAt: invitation.expiresAt, siteUrl }),
        };
        continue;
      }
      await tx.query(
        `UPDATE "accessRequests" SET status='approved', "companyId"=$2, "decidedBy"=$3, "decidedAt"=$4, version=version+1, "updatedAt"=$4 WHERE id=$1 AND "ownerId"=$5`,
        [row.id, companyId, fresh.member.id, now, fresh.ownerId],
      );
      result.approved++;
    }
    return result;
  });
}
