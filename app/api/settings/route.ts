import { requireAccess, requireAdmin } from '@/lib/access';
import { normalizeBrand } from '@/lib/brand-theme';
import { LOGO_MAX_BASE64 } from '@/lib/brand-logo';
import { removeLogo, saveLogo } from '@/lib/brand-logo-store';
import type { BrandSettings } from '@/lib/types';
import { ApiError, db, handle, json, parseBody, settingsSchema } from '@/lib/server';
import { acquireTicketWorkLock } from '@/lib/work-lock';
import { lockAccess } from '@/lib/ticket-mutations';
import { getSettingsInTransaction } from '@/lib/settings-transaction';
import { getEffectiveServicePolicy } from '@/lib/service-policies';
import { resolutionDeadline } from '@/lib/ticket-sla';
import { recordSecurityEvent } from '@/lib/security';
export async function PATCH(request: Request) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    // Room for a logo on top of the usual settings (lib/brand-logo.ts caps it).
    const data = await parseBody(request, settingsSchema, 100_000 + LOGO_MAX_BASE64);
    const settings = await db().transaction(async tx => {
      await acquireTicketWorkLock(tx, access.ownerId);
      const fresh = requireAdmin(await lockAccess(tx, access));
      if (data.notificationMemberIds?.length) {
        const eligible = await tx.query(
          `SELECT id FROM members WHERE "ownerId"=$1 AND "organizationId"=$2
          AND id=ANY($3::text[]) AND role IN ('owner','admin','agent') AND status IN ('active','invited') FOR SHARE`,
          [fresh.ownerId, fresh.organizationId, data.notificationMemberIds],
        );
        if (eligible.rows.length !== data.notificationMemberIds.length)
          throw new ApiError(400, 'Selecciona responsables del equipo con acceso activo o una invitación pendiente.');
      }
      const previous = await getSettingsInTransaction(tx, fresh.ownerId);
      // The brand is merged field by field: saving the colour alone keeps the look and the logo, and the other
      // way round. The logo itself travels as `logoUpload` and lives in its own table; the brand keeps its hash.
      let brand: BrandSettings | undefined;
      if (data.brand) {
        const { logoUpload, ...patch } = data.brand;
        brand = normalizeBrand({ ...previous.brand, ...patch });
        if (logoUpload === null) brand.logo = await removeLogo(tx, fresh.ownerId);
        else if (logoUpload !== undefined) brand.logo = await saveLogo(tx, fresh, logoUpload);
      }
      const next = { ...previous, ...data, ...(brand ? { brand } : {}) };
      let calendar;
      if (data.slaHours) {
        const policy = await getEffectiveServicePolicy(tx, fresh.ownerId, null, data.slaHours);
        calendar = policy.calendar;
        resolutionDeadline(new Date().toISOString(), 'urgent', {
          ...policy,
          slaHours: {
            ...data.slaHours,
            urgent: Math.max(...Object.values(data.slaHours)),
          },
        });
      }
      await tx.query(
        'INSERT INTO settings ("ownerId",data) VALUES ($1,$2) ON CONFLICT ("ownerId") DO UPDATE SET data=EXCLUDED.data',
        [fresh.ownerId, JSON.stringify(next)],
      );
      // Keep older clients and the new general SLA editor consistent.
      const hours = data.slaHours;
      if (
        hours &&
        (['urgent', 'high', 'normal', 'low'] as const).some(priority => hours[priority] !== previous.slaHours[priority])
      ) {
        const now = new Date().toISOString();
        // Materialize the first explicit legacy edit as well, so an open new
        // editor with inherited id=null/version=0 cannot overwrite that change.
        await tx.query(
          `INSERT INTO "servicePolicies" (id,"ownerId","scopeKey","customerCompanyId","calendarJson","slaHoursJson",version,"createdAt","updatedAt")
          VALUES ($1,$2,'default',NULL,$3,$4,1,$5,$5) ON CONFLICT ("ownerId","scopeKey") DO UPDATE
          SET "slaHoursJson"=EXCLUDED."slaHoursJson",version="servicePolicies".version+1,"updatedAt"=EXCLUDED."updatedAt"`,
          [crypto.randomUUID(), fresh.ownerId, JSON.stringify(calendar), JSON.stringify(hours), now],
        );
      }
      await recordSecurityEvent(tx, fresh, 'configuration_changed');
      return next;
    });
    return json({ settings });
  });
}
