import { z } from 'zod';
import { controlReply, controlRoute } from '@/lib/control-access';
import { listControlJobs, setControlJob, SWITCHABLE_JOBS } from '@/lib/control-jobs';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const setJobSchema = z.object({ id: z.enum(SWITCHABLE_JOBS), enabled: z.boolean() }).strict();

/** GET /api/control/jobs: what runs by itself, with its last run, errors and switches. */
export function GET(request: Request) {
  return controlRoute(request, async ({ access }) =>
    controlReply({ jobs: await listControlJobs(db(), access), generatedAt: new Date().toISOString() }),
  );
}

/** POST /api/control/jobs `{id, enabled}`: only the activation reminders switch, for now. */
export function POST(request: Request) {
  return controlRoute(request, async ({ access, json }) => {
    const body = setJobSchema.parse(json());
    return controlReply({ id: body.id, enabled: await setControlJob(db(), access, body.id, body.enabled) });
  });
}
