import { controlReply, controlRoute } from '@/lib/control-access';
import { listControlAccounts } from '@/lib/control-accounts';
import { countAccounts } from '@/lib/control-accounts-model';
import { db } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/control/accounts: every account of the workspace with its state; no links or tokens. */
export function GET(request: Request) {
  return controlRoute(request, async ({ access }) => {
    const accounts = await listControlAccounts(db(), access);
    return controlReply({ accounts, counts: countAccounts(accounts), generatedAt: new Date().toISOString() });
  });
}
