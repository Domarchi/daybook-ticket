import { z } from 'zod';
import { requireAccess, requireAdmin } from '@/lib/access';
import { decideAccessRequests } from '@/lib/access-requests';
import { RATE_RULES, consumeRateLimit } from '@/lib/rate-limit';
import { emailAddress, handle, json, parseBody } from '@/lib/server';

const decisionSchema = z
  .object({
    decision: z.enum(['ticket', 'not_ticket']),
    items: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            companyId: z
              .string()
              .uuid()
              .nullish()
              .transform(value => value || null),
            email: z
              .union([emailAddress, z.literal('')])
              .nullish()
              .transform(value => value || null),
          })
          .strict(),
      )
      .min(1, 'Elige al menos una persona.')
      .max(300, 'Decide hasta 300 personas por vez.'),
  })
  .strict();

/** The administrator decides who goes to Ticket. Recent password check required, like every write under /api/members. */
export async function POST(request: Request) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    await consumeRateLimit(access, RATE_RULES.memberImport);
    return json(await decideAccessRequests(access, await parseBody(request, decisionSchema)));
  });
}
