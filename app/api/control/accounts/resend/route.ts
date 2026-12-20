import { after } from 'next/server';
import { controlReply, controlRoute } from '@/lib/control-access';
import { previewResend, sendResend } from '@/lib/control-accounts';
import { resendBodySchema } from '@/lib/control-schemas';
import { drainOutboxBestEffort } from '@/lib/mail';
import { consumeRateLimit, RATE_RULES } from '@/lib/rate-limit';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST /api/control/accounts/resend.
 * `{preview: true, ids?}` answers who would get a new link and email, and who is left out and why.
 * `{preview: false, ids}` renews and queues the confirmed ids (at most 50); the outbox sends them at its own pace.
 */
export function POST(request: Request) {
  return controlRoute(request, async ({ access, json }) => {
    const body = resendBodySchema.parse(json());
    if (body.preview) return controlReply(await previewResend(db(), access, body.ids ?? null));
    await consumeRateLimit({ userId: `control:${access.ownerId}` }, RATE_RULES.memberImport);
    const result = await sendResend(db(), access, body.ids);
    if (result.queued.length) after(() => drainOutboxBestEffort(access.ownerId));
    return controlReply(result);
  });
}
