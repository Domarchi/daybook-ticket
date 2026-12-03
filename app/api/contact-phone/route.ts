import { requireAccess } from '@/lib/access';
import { confirmOwnContactPhone, confirmOwnContactPhoneSchema } from '@/lib/own-contact-phone';
import { requireActiveClient } from '@/lib/own-equipment';
import { consumeRateLimit, RATE_RULES } from '@/lib/rate-limit';
import { handle, json, parseBody } from '@/lib/server';
export const dynamic = 'force-dynamic';
/** «Confirma tu celular»: a client confirms or corrects their contact mobile once, at sign-in (launch, Phase 7). */
export async function PUT(request: Request) {
  return handle(async () => {
    const access = requireActiveClient(await requireAccess(request));
    await consumeRateLimit(access, RATE_RULES.ownContactPhone);
    return json(await confirmOwnContactPhone(access, await parseBody(request, confirmOwnContactPhoneSchema)));
  });
}
