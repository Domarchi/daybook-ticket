import type { PoolClient } from 'pg';
import { normalizeBrand } from './brand-theme';
import { DEFAULT_SETTINGS, type Settings } from './types';

/** Read configuration on the mutation's connection, after the workspace lock. */
export async function getSettingsInTransaction(tx: PoolClient, ownerId: string): Promise<Settings> {
  const row = (await tx.query<{ data: string }>('SELECT data FROM settings WHERE "ownerId"=$1', [ownerId])).rows[0];
  const settings: Settings = { ...structuredClone(DEFAULT_SETTINGS), ...(row ? JSON.parse(row.data) : {}) };
  // Rows saved before the corporate look only hold the colour.
  settings.brand = normalizeBrand(settings.brand);
  return settings;
}
