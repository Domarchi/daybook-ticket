import { requireAccess, requireAdmin } from '@/lib/access';
import { ApiError, handle, json } from '@/lib/server';
import { readAgentMetrics } from '@/lib/metrics-snapshot';
import { MetricsQueryError, parseMetricsQuery } from '@/lib/agent-metrics-model';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    let period;
    try {
      period = parseMetricsQuery(new URL(request.url).searchParams);
    } catch (error) {
      if (error instanceof MetricsQueryError) throw new ApiError(400, error.message);
      throw error;
    }
    // A read-only snapshot, without the ticket work lock: no ticket write waits for this report (I-1, F6 r1).
    return json(await readAgentMetrics(access, period));
  });
}
