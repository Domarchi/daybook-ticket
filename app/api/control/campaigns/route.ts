import { after } from 'next/server';
import { z } from 'zod';
import { controlReply, controlRoute } from '@/lib/control-access';
import {
  campaignsAvailable,
  campaignsSendingEnabled,
  createCampaign,
  dispatchDueCampaigns,
  listCampaigns,
  previewCampaign,
} from '@/lib/control-campaigns';
import { campaignInputSchema, CAMPAIGN_AUDIENCES } from '@/lib/control-campaigns-model';
import { drainOutboxBestEffort } from '@/lib/mail';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const previewSchema = z
  .object({
    preview: z.literal(true),
    kind: z.enum(['service', 'info']),
    audience: z
      .object({ type: z.enum(CAMPAIGN_AUDIENCES), companyId: z.string().trim().min(1).max(80).nullish() })
      .strict(),
    channels: z.object({ mail: z.boolean(), portal: z.boolean(), push: z.boolean() }).strict(),
  })
  .strict();

/** GET /api/control/campaigns: campaigns with their tracking, and whether sending is on in this deployment. */
export function GET(request: Request) {
  return controlRoute(request, async ({ access }) => {
    const database = db();
    if (!(await campaignsAvailable(database)))
      return controlReply({ available: false, sendingEnabled: campaignsSendingEnabled(), campaigns: [] });
    return controlReply({
      available: true,
      sendingEnabled: campaignsSendingEnabled(),
      campaigns: await listCampaigns(database, access),
    });
  });
}

/**
 * POST /api/control/campaigns. `{preview: true, kind, audience, channels}` counts who would receive it on each
 * channel; the full campaign (see campaignInputSchema) creates it, to send now or at `scheduledAt`.
 */
export function POST(request: Request) {
  return controlRoute(request, async ({ access, json }) => {
    const body = json() as { preview?: unknown } | undefined;
    const database = db();
    if (body && body.preview === true) {
      const input = previewSchema.parse(body);
      return controlReply(await previewCampaign(database, access, input));
    }
    const input = campaignInputSchema.parse(body);
    const id = await createCampaign(database, access, input);
    if (!input.scheduledAt || Date.parse(input.scheduledAt) <= Date.now())
      after(async () => {
        await dispatchDueCampaigns(database, access.ownerId);
        await drainOutboxBestEffort(access.ownerId);
      });
    return controlReply({ id }, 201);
  });
}
