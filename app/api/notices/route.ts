import { z } from 'zod';
import { requireAccess } from '@/lib/access';
import { dismissPortalNotice, portalNotices } from '@/lib/control-campaigns';
import { db, handle, json, parseBody } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/notices: the signed-in person's current portal notices (Centro de control campaigns). */
export async function GET(request: Request) {
  return handle(async () => {
    const access = await requireAccess(request);
    return json({ notices: await portalNotices(db(), access) });
  });
}

const dismissSchema = z.object({ id: z.string().uuid() }).strict();

/** POST /api/notices `{id}`: «Entendido»; the notice is not shown to this person again. */
export async function POST(request: Request) {
  return handle(async () => {
    const access = await requireAccess(request);
    const { id } = await parseBody(request, dismissSchema);
    await dismissPortalNotice(db(), access, id);
    return json({ ok: true });
  });
}
