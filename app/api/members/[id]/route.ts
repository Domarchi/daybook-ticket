import { handle, json, parseBody, patchMemberSchema, type RouteContext } from '@/lib/server';
import { requireAccess, requireAdmin } from '@/lib/access';
import { updateMember } from '@/lib/members';

export async function PATCH(request: Request, context: RouteContext) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    const id = (await context.params).id;
    const data = await parseBody(request, patchMemberSchema);
    // Inside: the work lock, the actor re-read, the row read by ownerId (404 for another workspace), the F1 attributes
    // (user accounts only, area of this workspace FOR SHARE) and one audit row with the old and the new values.
    return json(await updateMember(access, id, data));
  });
}
