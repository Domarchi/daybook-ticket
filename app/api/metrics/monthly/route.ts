import { requireAccess, requireAdmin } from '@/lib/access';
import { ApiError, handle, json } from '@/lib/server';
import { MetricsQueryError } from '@/lib/agent-metrics-model';
import { parseMonthlyMetricsQuery } from '@/lib/monthly-metrics-model';
import { readMonthlyMetrics } from '@/lib/monthly-metrics';

export const dynamic = 'force-dynamic';

/** F6: GET /api/metrics/monthly?from=YYYY-MM&months=1..12 — balance mensual y desempeño por agente. */
export async function GET(request: Request) {
  return handle(async () => {
    const access = requireAdmin(await requireAccess(request));
    let query;
    try {
      query = parseMonthlyMetricsQuery(new URL(request.url).searchParams);
    } catch (error) {
      if (error instanceof MetricsQueryError) throw new ApiError(400, error.message);
      throw error;
    }
    return json(await readMonthlyMetrics(access, query));
  });
}
