'use client';
import { isOverviewScope, type OverviewScope } from '@/lib/overview-cards';
import { workspaceStorageKey } from '@/lib/workspace-client';
import { useState } from 'react';

/**
 * «Mis tickets» / «Todo el espacio» of the Resumen, remembered per person and workspace (like the inbox filters). It
 * only chooses what the Resumen shows: what each person can see is decided by the server (scopeFor).
 */
function read(memberId: string): OverviewScope {
  try {
    const saved = localStorage.getItem(workspaceStorageKey(`daybook.overview.scope.v1.${memberId}`));
    return isOverviewScope(saved) ? saved : 'all';
  } catch {
    return 'all';
  }
}
export function useOverviewScope(memberId?: string) {
  const [state, setState] = useState<{ memberId?: string; scope: OverviewScope }>({ scope: 'all' });
  // Another person in the same tab (account switch) never inherits the previous person's choice.
  if (memberId !== state.memberId) setState({ memberId, scope: memberId ? read(memberId) : 'all' });
  const scope = state.memberId === memberId ? state.scope : 'all';
  const choose = (next: OverviewScope) => {
    setState({ memberId, scope: next });
    if (memberId)
      try {
        localStorage.setItem(workspaceStorageKey(`daybook.overview.scope.v1.${memberId}`), next);
      } catch {
        /* The choice still holds in memory. */
      }
  };
  return { scope, choose };
}
