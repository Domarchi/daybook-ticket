import { controlReply, controlRoute } from '@/lib/control-access';
import { CONTROL_FEATURES } from '@/lib/control-handler';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/control/ping: the Centro de control checks the connection and shows the workspace name. */
export function GET(request: Request) {
  return controlRoute(request, async ({ access }) => {
    const organization = await db()
      .prepare('SELECT name FROM organizations WHERE id=$1 AND "ownerId"=$2')
      .bind(access.organizationId, access.ownerId)
      .first<{ name: string }>();
    return controlReply({
      app: 'ticket',
      version: 1,
      workspace: { name: organization?.name ?? '' },
      features: [...CONTROL_FEATURES],
    });
  });
}
