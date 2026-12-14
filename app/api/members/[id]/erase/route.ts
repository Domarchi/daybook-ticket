import { z } from 'zod';
import { requireAccess, requireAdmin } from '@/lib/access';
import { ERASE_CONFIRMATION, eraseMemberInTransaction } from '@/lib/member-erasure';
import { db, handle, json, parseBody, type RouteContext } from '@/lib/server';
import { lockAccess } from '@/lib/ticket-mutations';
import { acquireTicketWorkLock } from '@/lib/work-lock';

const schema = z.object({ confirmation: z.literal(ERASE_CONFIRMATION) }).strict();

/**
 * «Eliminar y anonimizar»: deletes a person's account and personal data in this workspace (see lib/member-erasure.ts).
 * Administrators only, with the same limits as revoking, a typed confirmation and a fresh identity check (every
 * POST under /api/members needs one).
 */
export async function POST(request: Request, context: RouteContext) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    const id = z
      .string()
      .min(1)
      .max(80)
      .parse((await context.params).id);
    await parseBody(request, schema);
    return json(
      await db().transaction(async tx => {
        await acquireTicketWorkLock(tx, access.ownerId);
        const fresh = requireAdmin(await lockAccess(tx, access));
        return eraseMemberInTransaction(tx, fresh, id);
      }),
    );
  });
}
