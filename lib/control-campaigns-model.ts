import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Comunicados del Centro de control (E3, migration 0022). Pure rules: who receives a campaign on each channel, the
 * opt-out link and the email itself. The database side is lib/control-campaigns.ts.
 *
 * - «Aviso de servicio» (service) reaches everyone in the audience; «Informativo» (info) skips people who opted out.
 * - Test accounts and revoked people never receive anything.
 * - The portal notice only reaches people who can sign in (active accounts); email also reaches pending invitations
 *   when the audience asks for them, but never an address whose last invitation bounced.
 */
export const CAMPAIGN_AUDIENCES = ['all', 'clients', 'team', 'pending', 'company'] as const;
export type CampaignAudience = { type: (typeof CAMPAIGN_AUDIENCES)[number]; companyId?: string | null };
export type CampaignKind = 'service' | 'info';
export type CampaignStatus = 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';

const isoDate = z
  .string()
  .trim()
  .refine(value => Number.isFinite(Date.parse(value)), 'Fecha no válida.');

export const campaignInputSchema = z
  .object({
    kind: z.enum(['service', 'info']),
    subject: z.string().trim().min(3, 'Escribe un asunto.').max(140),
    body: z.string().trim().min(10, 'Escribe el mensaje.').max(5000),
    shortText: z.string().trim().min(3, 'Escribe el texto corto.').max(120),
    audience: z
      .object({ type: z.enum(CAMPAIGN_AUDIENCES), companyId: z.string().trim().min(1).max(80).nullish() })
      .strict()
      .refine(audience => audience.type !== 'company' || Boolean(audience.companyId), 'Elige la empresa.'),
    channels: z.object({ mail: z.boolean(), portal: z.boolean(), push: z.boolean() }).strict(),
    /** null or absent: send now. */
    scheduledAt: isoDate.nullish(),
    portalUntil: isoDate.nullish(),
  })
  .strict()
  .refine(input => input.channels.mail || input.channels.portal, 'Elige al menos el correo o el aviso en el portal.')
  .refine(input => !input.channels.push, 'El aviso al celular para comunicados llega en una entrega siguiente.');
export type CampaignInput = z.infer<typeof campaignInputSchema>;

export type AudienceMember = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  userId: string | null;
  isTest: boolean;
  customerCompanyId: string | null;
  /** The last invitation email to this person bounced. */
  bounced: boolean;
  optedOut: boolean;
};

export type AudienceExclusion = 'test' | 'revoked' | 'opted_out' | 'bounced' | 'invalid_email' | 'not_active';

export type AudiencePlan = {
  /** Everyone in the audience who gets something. */
  members: string[];
  mail: string[];
  portal: string[];
  excluded: { id: string; reason: AudienceExclusion }[];
};

const EMAIL = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const TEAM = new Set(['owner', 'admin', 'agent']);

function inAudience(member: AudienceMember, audience: CampaignAudience): boolean {
  switch (audience.type) {
    case 'all':
      return true;
    case 'clients':
      return member.role === 'client';
    case 'team':
      return TEAM.has(member.role);
    case 'pending':
      return member.status === 'invited' && !member.userId;
    case 'company':
      return member.role === 'client' && member.customerCompanyId === audience.companyId;
  }
}

export function planAudience(
  members: AudienceMember[],
  audience: CampaignAudience,
  kind: CampaignKind,
  channels: { mail: boolean; portal: boolean },
): AudiencePlan {
  const plan: AudiencePlan = { members: [], mail: [], portal: [], excluded: [] };
  for (const member of members) {
    if (!inAudience(member, audience)) continue;
    if (member.isTest) {
      plan.excluded.push({ id: member.id, reason: 'test' });
      continue;
    }
    if (member.status === 'revoked') {
      plan.excluded.push({ id: member.id, reason: 'revoked' });
      continue;
    }
    if (kind === 'info' && member.optedOut) {
      plan.excluded.push({ id: member.id, reason: 'opted_out' });
      continue;
    }
    const active = member.status === 'active' && Boolean(member.userId);
    const mail = channels.mail && EMAIL.test(member.email) && !member.bounced;
    const portal = channels.portal && active;
    if (!mail && !portal) {
      const reason: AudienceExclusion = !channels.mail
        ? 'not_active'
        : member.bounced
          ? 'bounced'
          : !EMAIL.test(member.email)
            ? 'invalid_email'
            : 'not_active';
      plan.excluded.push({ id: member.id, reason });
      continue;
    }
    plan.members.push(member.id);
    if (mail) plan.mail.push(member.id);
    if (portal) plan.portal.push(member.id);
  }
  return plan;
}

/** Campaigns sent at once keep their portal notice for a week unless an end is given. */
export const DEFAULT_PORTAL_DAYS = 7;
export const MAX_CAMPAIGN_RECIPIENTS = 2000;

export function portalEnd(input: { scheduledAt: string; portalUntil?: string | null }): string {
  if (input.portalUntil) return new Date(input.portalUntil).toISOString();
  return new Date(Date.parse(input.scheduledAt) + DEFAULT_PORTAL_DAYS * 24 * 3600 * 1000).toISOString();
}

// ---- Opt-out link: signed, no database token. ----

/** The signature covers the encoded subject itself, so no two (owner, member) pairs can share one. */
function optOutMac(secret: string, subject: string) {
  return createHmac('sha256', secret).update(`daybook-optout-v1.${subject}`).digest();
}

export function optOutToken(secret: string, ownerId: string, memberId: string): string {
  const subject = Buffer.from(JSON.stringify([ownerId, memberId])).toString('base64url');
  return `${subject}.${optOutMac(secret, subject).toString('base64url')}`;
}

export function readOptOutToken(secret: string, token: string): { ownerId: string; memberId: string } | null {
  if (!secret || typeof token !== 'string' || token.length > 600) return null;
  const [subject, signature] = token.split('.');
  if (!subject || !signature) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(subject, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2 || !parsed.every(item => typeof item === 'string' && item))
    return null;
  const [ownerId, memberId] = parsed as [string, string];
  const expected = optOutMac(secret, subject);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { ownerId, memberId };
}

// ---- The email. ----

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
}

export type CampaignMail = { subject: string; text: string; html: string };

export function buildCampaignMail(input: {
  kind: CampaignKind;
  subject: string;
  body: string;
  name: string;
  brandName: string;
  portalUrl: string;
  optOutUrl: string | null;
}): CampaignMail {
  const first = input.name.trim().split(/\s+/)[0] || '';
  const greeting = first ? `Hola ${first}:` : 'Hola:';
  const footer =
    input.kind === 'info' && input.optOutUrl
      ? `Recibes este comunicado porque tienes una cuenta en ${input.brandName}. Para no recibir más comunicados informativos: ${input.optOutUrl}`
      : `Aviso de servicio: lo recibes porque tienes una cuenta en ${input.brandName}.`;
  const text = [greeting, '', input.body, '', `Entrar: ${input.portalUrl}`, '', footer].join('\n');
  const paragraphs = input.body
    .split(/\n{2,}/)
    .map(part => `<p style="margin:0 0 14px">${escapeHtml(part).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const footerHtml =
    input.kind === 'info' && input.optOutUrl
      ? `Recibes este comunicado porque tienes una cuenta en ${escapeHtml(input.brandName)}. <a href="${escapeHtml(input.optOutUrl)}" style="color:#69675f">No recibir más comunicados informativos</a>.`
      : `Aviso de servicio: lo recibes porque tienes una cuenta en ${escapeHtml(input.brandName)}.`;
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f7f8f9;font-family:Arial,Helvetica,sans-serif;color:#11120f">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<div style="background:#ffffff;border:1px solid #d9dbdc;border-radius:12px;padding:24px;font-size:15px;line-height:1.6">
<p style="margin:0 0 14px">${escapeHtml(greeting)}</p>${paragraphs}
<p style="margin:20px 0 0"><a href="${escapeHtml(input.portalUrl)}" style="display:inline-block;background:#11120f;color:#f3efe4;text-decoration:none;font-weight:bold;padding:10px 16px;border-radius:8px">Entrar a ${escapeHtml(input.brandName)}</a></p>
</div>
<p style="margin:16px 4px 0;font-size:12px;line-height:1.5;color:#69675f">${footerHtml}</p>
</div></body></html>`;
  return { subject: input.subject, text, html };
}

export const AUDIENCE_LABEL: Record<CampaignAudience['type'], string> = {
  all: 'Todos',
  clients: 'Solo clientes',
  team: 'Solo equipo',
  pending: 'Solo pendientes',
  company: 'Una empresa',
};
