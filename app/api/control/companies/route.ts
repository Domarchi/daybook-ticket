import { controlReply, controlRoute } from '@/lib/control-access';
import { listControlCompanies } from '@/lib/control-invite';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/control/companies: the customer companies of the workspace of the key, for the Centro's company picker. */
export function GET(request: Request) {
  return controlRoute(request, async ({ access }) =>
    controlReply({ ok: true, companies: await listControlCompanies(db(), access) }),
  );
}
