import { z } from 'zod';
import { requireAccess, requireAdmin } from '@/lib/access';
import { updateMemberArea } from '@/lib/member-areas';
import { patchAreaSchema } from '@/lib/member-attributes-model';
import { handle, json, parseBody, type RouteContext } from '@/lib/server';

/**
 * F1: rename, archive or restore an area, with expectedVersion (409 when it changed meanwhile). There is no DELETE: a
 * person keeps pointing at an archived area, and the area cannot be chosen for anybody new.
 */
export async function PATCH(request: Request, context: RouteContext) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    const id = z
      .string()
      .uuid()
      .parse((await context.params).id);
    const data = await parseBody(request, patchAreaSchema);
    return json({ area: await updateMemberArea(access, id, data) });
  });
}
