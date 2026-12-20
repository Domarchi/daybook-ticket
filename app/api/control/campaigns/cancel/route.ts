import { z } from 'zod';
import { controlReply, controlRoute } from '@/lib/control-access';
import { cancelCampaign } from '@/lib/control-campaigns';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ id: z.string().uuid() }).strict();

/** POST /api/control/campaigns/cancel `{id}`: drops a scheduled campaign or stops one being sent. */
export function POST(request: Request) {
  return controlRoute(request, async ({ access, json }) => {
    const { id } = schema.parse(json());
    return controlReply({ id, status: await cancelCampaign(db(), access, id) });
  });
}
