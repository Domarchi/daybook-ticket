import { after } from 'next/server';
import { controlReply, controlRoute } from '@/lib/control-access';
import { inviteFromControl } from '@/lib/control-invite';
import { inviteBodySchema } from '@/lib/control-invite-model';
import { drainOutboxBestEffort } from '@/lib/mail';
import { consumeRateLimit, RATE_RULES } from '@/lib/rate-limit';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * POST /api/control/accounts/invite. Invites one end user (`role: 'requester'`, stored as `client`) to a company of the
 * workspace of the key. `dryRun` only says what would happen. The same `requestId` within 24 hours answers the same
 * invitation without a second one. Limits: 30 real calls a minute per key (120 for dry runs).
 */
export function POST(request: Request) {
  return controlRoute(request, async ({ access, json }) => {
    const body = inviteBodySchema.parse(json());
    await consumeRateLimit(
      { userId: `control:${access.ownerId}` },
      body.dryRun ? RATE_RULES.controlInviteDryRun : RATE_RULES.controlInvite,
    );
    const result = await inviteFromControl(db(), access, body);
    if (result.queued) after(() => drainOutboxBestEffort(access.ownerId));
    return controlReply(result.response);
  });
}
