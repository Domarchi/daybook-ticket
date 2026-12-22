import type { PoolClient } from 'pg';
import type { Database } from '../db/database';
import type { AccessContext } from './access';
import { lockControlAccess, recordControlAudit } from './control-access';
import {
  buildCampaignMail,
  MAX_CAMPAIGN_RECIPIENTS,
  optOutToken,
  planAudience,
  portalEnd,
  type AudienceMember,
  type AudiencePlan,
  type CampaignAudience,
  type CampaignInput,
  type CampaignKind,
  type CampaignStatus,
} from './control-campaigns-model';
import { latestInvitationBounced } from './invitation-reminders-model';
import { mailQueueStatus } from './mail';
import { notificationEnvironment } from './mail-templates';
import type { MailPayload } from './mail-templates';
import { ApiError } from './server';
import { acquireTicketWorkLock } from './work-lock';

/**
 * Comunicados del Centro de control, database side (migration 0022; rules in lib/control-campaigns-model.ts).
 *
 * Two independent locks keep this off until it is wanted:
 * - the tables must exist (migration 0022 applied), else every call answers 503 and nothing is read;
 * - sending needs DAYBOOK_CAMPAIGNS_ENABLED=1 in this deployment, else a campaign can be previewed but not created
 *   and the tick dispatches nothing.
 * Mail goes through the outbox (event `campaign`), so it keeps the sender, the pace, the monthly quota and the
 * delivery tracking of every other email. The portal notice is read by the person's own session.
 */
let tablesPresent: boolean | null = null;

export async function campaignsAvailable(database: Database): Promise<boolean> {
  if (tablesPresent) return true;
  const row = await database
    .prepare(`SELECT to_regclass('public."controlCampaigns"') IS NOT NULL AS present`)
    .first<{ present: boolean }>();
  tablesPresent = Boolean(row?.present);
  return tablesPresent;
}

export function campaignsSendingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DAYBOOK_CAMPAIGNS_ENABLED === '1';
}

async function requireTables(database: Database) {
  if (!(await campaignsAvailable(database)))
    throw new ApiError(503, 'Los comunicados todavía no están disponibles en este espacio (falta la migración 0022).');
}

type Queryable = Pick<PoolClient, 'query'>;
/** Workspaces larger than this are read in one go only up to here; past it the audience must be narrowed. */
const MAX_WORKSPACE_MEMBERS = 20000;

async function audienceMembers(
  client: Queryable,
  access: Pick<AccessContext, 'ownerId' | 'organizationId'>,
): Promise<AudienceMember[]> {
  const rows = (
    await client.query<Omit<AudienceMember, 'bounced'>>(
      `SELECT m.id, m.name, m.email, m.role, m.status, m."userId", COALESCE(m."isTest", false) AS "isTest",
        m."customerCompanyId", (o."memberId" IS NOT NULL) AS "optedOut"
      FROM members m
      LEFT JOIN "communicationOptOuts" o ON o."ownerId"=m."ownerId" AND o."memberId"=m.id
      WHERE m."ownerId"=$1 AND m."organizationId"=$2
      ORDER BY m."createdAt", m.id LIMIT ${MAX_WORKSPACE_MEMBERS + 1}`,
      [access.ownerId, access.organizationId],
    )
  ).rows;
  if (rows.length > MAX_WORKSPACE_MEMBERS)
    throw new ApiError(409, 'Este espacio es demasiado grande para un solo comunicado.');
  const invited = rows.filter(row => row.status === 'invited').map(row => row.id);
  const bounced = new Set<string>();
  if (invited.length) {
    const mails = (
      await client.query<{
        recipientMemberId: string;
        event: 'invitation' | 'invitation_reminder';
        status: string;
        createdAt: string;
        bouncedAt: string | null;
      }>(
        `SELECT "recipientMemberId", event, status, "createdAt", "bouncedAt" FROM "mailOutbox"
        WHERE "ownerId"=$1 AND event IN ('invitation','invitation_reminder') AND "recipientMemberId" IN (SELECT jsonb_array_elements_text($2::jsonb))`,
        [access.ownerId, JSON.stringify(invited)],
      )
    ).rows;
    const byMember = new Map<string, typeof mails>();
    for (const mail of mails)
      byMember.set(mail.recipientMemberId, [...(byMember.get(mail.recipientMemberId) || []), mail]);
    for (const [id, list] of byMember) if (latestInvitationBounced(list)) bounced.add(id);
  }
  return rows.map(row => ({
    ...row,
    isTest: Boolean(row.isTest),
    optedOut: Boolean(row.optedOut),
    bounced: bounced.has(row.id),
  }));
}

async function checkCompany(database: Database, access: AccessContext, audience: CampaignAudience) {
  if (audience.type !== 'company') return null;
  const company = await database
    .prepare('SELECT id, name FROM "customerCompanies" WHERE id=$1 AND "ownerId"=$2 AND "organizationId"=$3')
    .bind(audience.companyId ?? null, access.ownerId, access.organizationId)
    .first<{ id: string; name: string }>();
  if (!company) throw new ApiError(400, 'La empresa no está disponible.');
  return company;
}

export type CampaignPreview = {
  audience: number;
  mail: number;
  portal: number;
  excluded: Record<string, number>;
  sample: { name: string; email: string }[];
  sendingEnabled: boolean;
  /** Over MAX_CAMPAIGN_RECIPIENTS: split it (for example by company) before sending. */
  tooMany: boolean;
  companies: { id: string; name: string }[];
};

export async function previewCampaign(
  database: Database,
  access: AccessContext,
  input: Pick<CampaignInput, 'kind' | 'audience' | 'channels'>,
): Promise<CampaignPreview> {
  await requireTables(database);
  await checkCompany(database, access, input.audience);
  const members = await database.transaction(tx => audienceMembers(tx, access));
  const plan = planAudience(members, input.audience, input.kind, input.channels);
  const byId = new Map(members.map(member => [member.id, member]));
  const excluded: Record<string, number> = {};
  for (const item of plan.excluded) excluded[item.reason] = (excluded[item.reason] || 0) + 1;
  const companies = (
    await database
      .prepare(
        'SELECT id, name FROM "customerCompanies" WHERE "ownerId"=$1 AND "organizationId"=$2 ORDER BY name, id LIMIT 300',
      )
      .bind(access.ownerId, access.organizationId)
      .all<{ id: string; name: string }>()
  ).results;
  return {
    audience: plan.members.length,
    mail: plan.mail.length,
    portal: plan.portal.length,
    excluded,
    sample: plan.members.slice(0, 5).map(id => ({ name: byId.get(id)!.name, email: byId.get(id)!.email })),
    sendingEnabled: campaignsSendingEnabled(),
    tooMany: plan.members.length > MAX_CAMPAIGN_RECIPIENTS,
    companies,
  };
}

export async function createCampaign(database: Database, access: AccessContext, input: CampaignInput): Promise<string> {
  await requireTables(database);
  if (!campaignsSendingEnabled())
    throw new ApiError(
      409,
      'Los envíos masivos están apagados en este espacio. Se encienden con DAYBOOK_CAMPAIGNS_ENABLED=1 en Vercel.',
    );
  await checkCompany(database, access, input.audience);
  const now = new Date();
  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : now;
  if (scheduledAt.getTime() < now.getTime() - 5 * 60 * 1000) throw new ApiError(400, 'La fecha de envío ya pasó.');
  if (scheduledAt.getTime() > now.getTime() + 90 * 24 * 3600 * 1000)
    throw new ApiError(400, 'Programa el envío dentro de los próximos 90 días.');
  const portalUntil = input.channels.portal
    ? portalEnd({ scheduledAt: scheduledAt.toISOString(), portalUntil: input.portalUntil })
    : null;
  if (portalUntil && Date.parse(portalUntil) <= scheduledAt.getTime())
    throw new ApiError(400, 'El aviso del portal debe terminar después del envío.');
  const audienceSize = planAudience(
    await database.transaction(tx => audienceMembers(tx, access)),
    input.audience,
    input.kind,
    input.channels,
  ).members.length;
  if (!audienceSize) throw new ApiError(400, 'Nadie de este público recibiría el comunicado.');
  if (audienceSize > MAX_CAMPAIGN_RECIPIENTS)
    throw new ApiError(
      409,
      `Son ${audienceSize} personas: divide el envío (por empresa) en grupos de hasta ${MAX_CAMPAIGN_RECIPIENTS}.`,
    );
  const id = crypto.randomUUID();
  await database.transaction(async tx => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = await lockControlAccess(tx, access);
    await tx.query(
      `INSERT INTO "controlCampaigns" (id,"ownerId",kind,subject,body,"shortText",audience,"sendMail","sendPortal","sendPush",status,"scheduledAt","portalUntil","createdBy","createdAt","updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,'scheduled',$10,$11,$12,$13,$13)`,
      [
        id,
        fresh.ownerId,
        input.kind,
        input.subject,
        input.body,
        input.shortText,
        JSON.stringify({ type: input.audience.type, companyId: input.audience.companyId ?? null }),
        input.channels.mail,
        input.channels.portal,
        scheduledAt.toISOString(),
        portalUntil,
        fresh.member.id,
        now.toISOString(),
      ],
    );
    await recordControlAudit(tx, fresh, 'setting_changed', `campaign_created:${id}`);
  });
  return id;
}

type CampaignRow = {
  id: string;
  ownerId: string;
  kind: CampaignKind;
  subject: string;
  body: string;
  shortText: string;
  audience: string;
  sendMail: boolean;
  sendPortal: boolean;
  status: CampaignStatus;
  scheduledAt: string;
  portalUntil: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  recipientCount: number;
  failureCode: string | null;
  createdAt: string;
};

/** Deterministic refusals: retrying would fail the same way, so the campaign ends as `failed` with the reason. */
const TERMINAL_DISPATCH_ERRORS = new Set(['workspace_quota_exceeded', 'workspace_paused']);

function dispatchFailure(error: unknown): string | null {
  const message = (error as { message?: string })?.message || '';
  if (TERMINAL_DISPATCH_ERRORS.has(message)) return message;
  if (error instanceof ApiError && error.status === 409) return 'too_many_recipients';
  return null;
}

/**
 * Called by the notification tick: turns due campaigns into recipients and queued emails, one campaign at a time.
 * Rows are written in bulk (two statements per campaign); a campaign that cannot be sent for a lasting reason ends
 * as `failed` instead of blocking the ones after it; anything else is left `scheduled` for the next tick.
 */
export async function dispatchDueCampaigns(
  database: Database,
  ownerId: string,
  now: Date = new Date(),
  deadline: number = Date.now() + 20000,
): Promise<number> {
  if (!campaignsSendingEnabled() || !(await campaignsAvailable(database))) return 0;
  let dispatched = 0;
  for (let round = 0; round < 3 && Date.now() < deadline - 5000; round++) {
    let current: string | null = null;
    try {
      const done = await database.transaction(async tx => {
        await acquireTicketWorkLock(tx, ownerId);
        const campaign = (
          await tx.query<CampaignRow>(
            `SELECT * FROM "controlCampaigns" WHERE "ownerId"=$1 AND status='scheduled' AND "scheduledAt"<=$2
             ORDER BY "scheduledAt", id LIMIT 1 FOR UPDATE SKIP LOCKED`,
            [ownerId, now.toISOString()],
          )
        ).rows[0];
        if (!campaign) return false;
        current = campaign.id;
        const organization = (
          await tx.query<{ id: string }>('SELECT id FROM organizations WHERE "ownerId"=$1', [ownerId])
        ).rows[0];
        if (!organization) return false;
        const plan: AudiencePlan = planAudience(
          await audienceMembers(tx, { ownerId, organizationId: organization.id }),
          JSON.parse(campaign.audience),
          campaign.kind,
          { mail: campaign.sendMail, portal: campaign.sendPortal },
        );
        if (plan.members.length > MAX_CAMPAIGN_RECIPIENTS) throw new ApiError(409, 'too_many_recipients');
        const stamp = now.toISOString();
        await tx.query(
          `INSERT INTO "controlCampaignRecipients" ("campaignId","ownerId","memberId","createdAt")
           SELECT $1, $2, value, $3 FROM jsonb_array_elements_text($4::jsonb) ON CONFLICT DO NOTHING`,
          [campaign.id, ownerId, stamp, JSON.stringify(plan.members)],
        );
        if (plan.mail.length) {
          // The same columns notificationStatements writes, for many recipients at once (event `campaign`).
          await tx.query(
            `INSERT INTO "mailOutbox" (id,"ownerId","eventKey",event,"recipientMemberId",status,attempts,"createdAt","updatedAt","templateVersion",environment)
             SELECT gen_random_uuid()::text, $1, 'campaign:' || $2 || ':' || value, 'campaign', value, $3, 0, $4, $4, 3, $5
             FROM jsonb_array_elements_text($6::jsonb) ON CONFLICT("eventKey") DO NOTHING`,
            [ownerId, campaign.id, mailQueueStatus(), stamp, notificationEnvironment(), JSON.stringify(plan.mail)],
          );
          await tx.query(
            `UPDATE "controlCampaignRecipients" r SET "mailOutboxId"=o.id FROM "mailOutbox" o
             WHERE r."campaignId"=$1 AND r."ownerId"=$2 AND o."ownerId"=$2 AND o."eventKey"='campaign:' || $1 || ':' || r."memberId"`,
            [campaign.id, ownerId],
          );
        }
        await tx.query(
          `UPDATE "controlCampaigns" SET status='sent',"startedAt"=$2,"finishedAt"=$2,"recipientCount"=$3,"updatedAt"=$2 WHERE id=$1 AND "ownerId"=$4`,
          [campaign.id, stamp, plan.members.length, ownerId],
        );
        return true;
      });
      if (!done) break;
      dispatched++;
    } catch (error) {
      const reason = dispatchFailure(error);
      if (!reason || !current) throw error;
      await database
        .prepare(
          `UPDATE "controlCampaigns" SET status='failed',"failureCode"=$3,"updatedAt"=$4 WHERE id=$1 AND "ownerId"=$2 AND status='scheduled'`,
        )
        .bind(current, ownerId, reason, new Date().toISOString())
        .run();
    }
  }
  return dispatched;
}

async function campaignForOutbox(database: Database, ownerId: string, eventKey: string) {
  const match = /^campaign:([0-9a-f-]{36}):/.exec(eventKey);
  if (!match) return null;
  return database
    .prepare('SELECT * FROM "controlCampaigns" WHERE id=$1 AND "ownerId"=$2')
    .bind(match[1], ownerId)
    .first<CampaignRow>();
}

/** The outbox asks this before sending a `campaign` email: a cancelled campaign sends nothing more. */
export async function isCampaignMailEligible(
  database: Database,
  row: { ownerId: string; eventKey: string },
): Promise<boolean> {
  const campaign = await campaignForOutbox(database, row.ownerId, row.eventKey);
  if (!campaign || campaign.status !== 'sent') return false;
  // Re-checked at send time: someone who opted out (or became a test account) while the email waited gets nothing.
  const memberId = row.eventKey.slice(`campaign:${campaign.id}:`.length);
  const member = await database
    .prepare(
      `SELECT COALESCE(m."isTest", false) AS "isTest", EXISTS (SELECT 1 FROM "communicationOptOuts" o WHERE o."ownerId"=m."ownerId" AND o."memberId"=m.id) AS "optedOut"
       FROM members m WHERE m.id=$1 AND m."ownerId"=$2`,
    )
    .bind(memberId, row.ownerId)
    .first<{ isTest: boolean; optedOut: boolean }>();
  if (!member || member.isTest) return false;
  return campaign.kind === 'service' || !member.optedOut;
}

/** Builds the email at send time, with the workspace's live sender and brand, like every other outbox email. */
export async function campaignMailPayload(
  database: Database,
  row: { id: string; ownerId: string; eventKey: string; environment: string | null },
  recipient: { id: string; email: string },
  from: string,
  siteUrl: string,
  workspace: { brandName: string; home: string },
): Promise<MailPayload | null> {
  const campaign = await campaignForOutbox(database, row.ownerId, row.eventKey);
  if (!campaign) return null;
  const member = await database
    .prepare('SELECT name FROM members WHERE id=$1 AND "ownerId"=$2')
    .bind(recipient.id, row.ownerId)
    .first<{ name: string }>();
  const secret = process.env.BETTER_AUTH_SECRET || '';
  const optOutUrl =
    campaign.kind === 'info' && secret
      ? `${new URL('/baja', siteUrl).toString()}?t=${encodeURIComponent(optOutToken(secret, row.ownerId, recipient.id))}`
      : null;
  const mail = buildCampaignMail({
    kind: campaign.kind,
    subject: campaign.subject,
    body: campaign.body,
    name: member?.name || '',
    brandName: workspace.brandName,
    portalUrl: new URL(workspace.home, siteUrl).toString(),
    optOutUrl,
  });
  return {
    from,
    to: [recipient.email],
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    tags: [
      { name: 'app', value: 'daybook_ticket' },
      { name: 'environment', value: row.environment === 'production' ? 'production' : 'qa' },
      { name: 'outbox_id', value: row.id },
      { name: 'campaign', value: campaign.id },
    ],
  };
}

export type CampaignSummary = {
  id: string;
  kind: CampaignKind;
  subject: string;
  shortText: string;
  audience: CampaignAudience;
  channels: { mail: boolean; portal: boolean; push: boolean };
  status: CampaignStatus;
  failureCode: string | null;
  scheduledAt: string;
  portalUntil: string | null;
  recipientCount: number;
  createdAt: string;
  tracking: {
    mailQueued: number;
    mailSent: number;
    mailDelivered: number;
    mailBounced: number;
    mailFailed: number;
    portalSeen: number;
    portalDismissed: number;
  };
};

export async function listCampaigns(database: Database, access: AccessContext): Promise<CampaignSummary[]> {
  await requireTables(database);
  const rows = (
    await database
      .prepare(
        `SELECT c.*,
          COUNT(o.id) FILTER (WHERE o.status IN ('queued','processing','awaiting_configuration'))::integer AS "mailQueued",
          COUNT(o.id) FILTER (WHERE o.status='accepted')::integer AS "mailSent",
          COUNT(o.id) FILTER (WHERE o."deliveryStatus"='delivered')::integer AS "mailDelivered",
          COUNT(o.id) FILTER (WHERE o."bouncedAt" IS NOT NULL OR o."deliveryStatus" IN ('bounced','complained','suppressed'))::integer AS "mailBounced",
          COUNT(o.id) FILTER (WHERE o.status IN ('failed','unknown'))::integer AS "mailFailed",
          COUNT(r."memberId") FILTER (WHERE r."portalSeenAt" IS NOT NULL)::integer AS "portalSeen",
          COUNT(r."memberId") FILTER (WHERE r."portalDismissedAt" IS NOT NULL)::integer AS "portalDismissed"
        FROM "controlCampaigns" c
        LEFT JOIN "controlCampaignRecipients" r ON r."campaignId"=c.id AND r."ownerId"=c."ownerId"
        LEFT JOIN "mailOutbox" o ON o.id=r."mailOutboxId" AND o."ownerId"=c."ownerId"
        WHERE c."ownerId"=$1
        GROUP BY c.id ORDER BY c."createdAt" DESC LIMIT 100`,
      )
      .bind(access.ownerId)
      .all<
        CampaignRow & {
          sendPush: boolean;
          mailQueued: number;
          mailSent: number;
          mailDelivered: number;
          mailBounced: number;
          mailFailed: number;
          portalSeen: number;
          portalDismissed: number;
        }
      >()
  ).results;
  return rows.map(row => ({
    id: row.id,
    kind: row.kind,
    subject: row.subject,
    shortText: row.shortText,
    audience: JSON.parse(row.audience),
    channels: { mail: row.sendMail, portal: row.sendPortal, push: row.sendPush },
    status: row.status,
    failureCode: row.failureCode ?? null,
    scheduledAt: row.scheduledAt,
    portalUntil: row.portalUntil,
    recipientCount: row.recipientCount,
    createdAt: row.createdAt,
    tracking: {
      mailQueued: row.mailQueued,
      mailSent: row.mailSent,
      mailDelivered: row.mailDelivered,
      mailBounced: row.mailBounced,
      mailFailed: row.mailFailed,
      portalSeen: row.portalSeen,
      portalDismissed: row.portalDismissed,
    },
  }));
}

/** A scheduled campaign is dropped; a sent one stops: queued emails are cancelled and the portal notice ends now. */
export async function cancelCampaign(database: Database, access: AccessContext, id: string): Promise<'cancelled'> {
  await requireTables(database);
  return database.transaction(async (tx: PoolClient) => {
    await acquireTicketWorkLock(tx, access.ownerId);
    const fresh = await lockControlAccess(tx, access);
    const campaign = (
      await tx.query<CampaignRow>('SELECT * FROM "controlCampaigns" WHERE id=$1 AND "ownerId"=$2 FOR UPDATE', [
        id,
        fresh.ownerId,
      ])
    ).rows[0];
    if (!campaign) throw new ApiError(404, 'El comunicado no está disponible.');
    if (campaign.status === 'cancelled') return 'cancelled' as const;
    const now = new Date().toISOString();
    await tx.query(
      `UPDATE "mailOutbox" SET status='cancelled',"updatedAt"=$1,"nextAttemptAt"=NULL
       WHERE "ownerId"=$2 AND event='campaign' AND "eventKey" LIKE $3 AND status IN ('queued','awaiting_configuration')`,
      [now, fresh.ownerId, `campaign:${campaign.id}:%`],
    );
    await tx.query(
      `UPDATE "controlCampaigns" SET status='cancelled',"portalUntil"=CASE WHEN "portalUntil" IS NULL THEN NULL ELSE $2 END,"updatedAt"=$2 WHERE id=$1 AND "ownerId"=$3`,
      [campaign.id, now, fresh.ownerId],
    );
    await recordControlAudit(tx, fresh, 'setting_changed', `campaign_cancelled:${campaign.id}`);
    return 'cancelled' as const;
  });
}

// ---- Portal notice, read by the signed-in person (not by the Centro). ----

export type PortalNotice = { id: string; text: string; kind: CampaignKind };

export async function portalNotices(
  database: Database,
  access: { ownerId: string; member: { id: string } },
  now: Date = new Date(),
): Promise<PortalNotice[]> {
  if (!(await campaignsAvailable(database))) return [];
  const rows = (
    await database
      .prepare(
        `SELECT c.id, c."shortText" AS text, c.kind FROM "controlCampaignRecipients" r
        JOIN "controlCampaigns" c ON c.id=r."campaignId" AND c."ownerId"=r."ownerId"
        WHERE r."ownerId"=$1 AND r."memberId"=$2 AND r."portalDismissedAt" IS NULL AND c."sendPortal"=true
          AND c.status='sent' AND (c."portalUntil" IS NULL OR c."portalUntil">$3)
        ORDER BY c."scheduledAt" DESC LIMIT 3`,
      )
      .bind(access.ownerId, access.member.id, now.toISOString())
      .all<PortalNotice>()
  ).results;
  if (rows.length)
    await database
      .prepare(
        `UPDATE "controlCampaignRecipients" SET "portalSeenAt"=$3 WHERE "ownerId"=$1 AND "memberId"=$2 AND "portalSeenAt" IS NULL
         AND "campaignId" IN (SELECT jsonb_array_elements_text($4::jsonb))`,
      )
      .bind(access.ownerId, access.member.id, now.toISOString(), JSON.stringify(rows.map(row => row.id)))
      .run();
  return rows;
}

export async function dismissPortalNotice(
  database: Database,
  access: { ownerId: string; member: { id: string } },
  campaignId: string,
): Promise<void> {
  if (!(await campaignsAvailable(database))) return;
  const now = new Date().toISOString();
  await database
    .prepare(
      `UPDATE "controlCampaignRecipients" SET "portalDismissedAt"=$4, "portalSeenAt"=COALESCE("portalSeenAt",$4)
       WHERE "ownerId"=$1 AND "memberId"=$2 AND "campaignId"=$3`,
    )
    .bind(access.ownerId, access.member.id, campaignId, now)
    .run();
}

// ---- Opt-out (public link in informative emails). ----

export async function recordOptOut(database: Database, ownerId: string, memberId: string): Promise<boolean> {
  if (!(await campaignsAvailable(database))) return false;
  const member = await database
    .prepare('SELECT id FROM members WHERE id=$1 AND "ownerId"=$2')
    .bind(memberId, ownerId)
    .first<{ id: string }>();
  if (!member) return false;
  await database
    .prepare(
      `INSERT INTO "communicationOptOuts" ("ownerId","memberId","optedOutAt") VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
    )
    .bind(ownerId, memberId, new Date().toISOString())
    .run();
  // Informative emails still waiting for this person are dropped; service notices keep coming.
  await database
    .prepare(
      `UPDATE "mailOutbox" o SET status='cancelled',"updatedAt"=$3,"nextAttemptAt"=NULL FROM "controlCampaigns" c
       WHERE o."ownerId"=$1 AND o."recipientMemberId"=$2 AND o.event='campaign' AND o.status IN ('queued','awaiting_configuration')
         AND c."ownerId"=$1 AND c.kind='info' AND o."eventKey"='campaign:' || c.id || ':' || $2`,
    )
    .bind(ownerId, memberId, new Date().toISOString())
    .run();
  return true;
}
