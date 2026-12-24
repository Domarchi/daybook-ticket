import { requireAccess, requireAdmin, requireStaff } from '@/lib/access';
import { createMemberArea, listMemberAreas } from '@/lib/member-areas';
import { createAreaSchema } from '@/lib/member-attributes-model';
import { handle, json, parseBody } from '@/lib/server';

export const dynamic = 'force-dynamic';

/** F1: the area catalog of this workspace, for the team (a client reads only their own area, in /api/workspace). */
export async function GET(request: Request) {
  return handle(async () => {
    const access = requireStaff(await requireAccess(request));
    return json({ areas: await listMemberAreas(access) });
  });
}

/** F1: a new area; administrators only, re-checked inside the transaction (lib/member-areas.ts). */
export async function POST(request: Request) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    const data = await parseBody(request, createAreaSchema);
    return json({ area: await createMemberArea(access, data) }, 201);
  });
}
