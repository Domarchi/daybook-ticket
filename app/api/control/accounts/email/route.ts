import { after } from 'next/server';
import { controlReply, controlRoute } from '@/lib/control-access';
import { correctInvitationEmail } from '@/lib/control-accounts';
import { correctEmailBodySchema } from '@/lib/control-schemas';
import { drainOutboxBestEffort } from '@/lib/mail';
import { consumeRateLimit, RATE_RULES } from '@/lib/rate-limit';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST /api/control/accounts/email `{memberId, email}`: fixes a bounced invitation's address and reinvites. */
export function POST(request: Request) {
  return controlRoute(request, async ({ access, json }) => {
    const body = correctEmailBodySchema.parse(json());
    await consumeRateLimit({ userId: `control:${access.ownerId}` }, RATE_RULES.memberImport);
    await correctInvitationEmail(db(), access, body.memberId, body.email);
    after(() => drainOutboxBestEffort(access.ownerId));
    return controlReply({ ok: true });
  });
}
