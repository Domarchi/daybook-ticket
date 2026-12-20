import { recordOptOut } from '@/lib/control-campaigns';
import { readOptOutToken } from '@/lib/control-campaigns-model';
import { db, handle, json } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/communications/unsubscribe `t=<token>`: the «no recibir más comunicados informativos» link. The token is
 * signed (lib/control-campaigns-model.ts), so no session is needed; service notices keep arriving.
 */
export async function POST(request: Request) {
  return handle(async () => {
    const form = await request.formData().catch(() => null);
    const token = String(form?.get('t') || '');
    const subject = readOptOutToken(process.env.BETTER_AUTH_SECRET || '', token);
    if (!subject) return json({ error: 'El enlace no es válido.' }, 400);
    const done = await recordOptOut(db(), subject.ownerId, subject.memberId);
    if (!done) return json({ error: 'El enlace ya no está disponible.' }, 404);
    // DAYBOOK_SITE_URL, not request.url: behind the proxy Next may rebuild the request URL with an internal address.
    return Response.redirect(new URL('/baja?listo=1', process.env.DAYBOOK_SITE_URL || request.url), 303);
  });
}
