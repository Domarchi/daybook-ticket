import { z } from 'zod';
import { requireAccess, requireAdmin } from '@/lib/access';
import { configureFormIntake, readAccessRequests } from '@/lib/access-requests';
import { INTAKE_MODES } from '@/lib/access-request-model';
import { handle, json, parseBody } from '@/lib/server';

const configureSchema = z
  .object({ mode: z.enum(INTAKE_MODES).optional(), rotateKey: z.boolean().optional() })
  .strict()
  .refine(value => value.mode !== undefined || value.rotateKey, 'Indica qué cambiar.');

/** «Solicitudes de acceso»: the answers that arrived from the registration form. Admins only. */
export async function GET(request: Request) {
  return handle(async () => json(await readAccessRequests(requireAdmin(await requireAccess(request)))));
}

/** Turns registration by form off, on trial or on, or replaces its key (shown once). Recent password check required. */
export async function POST(request: Request) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    return json(await configureFormIntake(access, await parseBody(request, configureSchema)));
  });
}
