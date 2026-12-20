/**
 * Marca por empresa, outside the desk: who a workspace is (name, brand, logo) for the two places that show it
 * without a signed-in member on screen, the emails and the sign-in page. Server only.
 */
import type { Database } from '../db/database';
import { normalizeBrand } from './brand-theme';
import { DEFAULT_SETTINGS, type BrandSettings } from './types';

export interface WorkspaceBrand {
  workspaceId: string;
  /** The company's name as the desk's bar shows it. */
  name: string;
  brand: BrandSettings;
  /** The stored PNG as base64, when the brand has a logo and its table exists. */
  logoBase64: string | null;
}

/** Migration 0021 not applied: the logo table is missing and the brand simply has no picture. */
const missingTable = (error: unknown) => (error as { code?: string } | null)?.code === '42P01';

async function read(database: Database, where: 'o."ownerId"' | 'o.id', value: string): Promise<WorkspaceBrand | null> {
  const row = await database
    .prepare(
      `SELECT o.id,o."ownerId",o.name,s.data FROM organizations o LEFT JOIN settings s ON s."ownerId"=o."ownerId" WHERE ${where}=$1`,
    )
    .bind(value)
    .first<{ id: string; ownerId: string; name: string | null; data: string | null }>();
  if (!row) return null;
  let stored: { brand?: unknown; brandName?: unknown } = {};
  try {
    stored = row.data ? JSON.parse(row.data) : {};
  } catch {
    // Unreadable settings: the workspace keeps Daybook's look, as the desk would show it with defaults.
  }
  const brand = normalizeBrand(stored.brand);
  const name = row.name || (typeof stored.brandName === 'string' && stored.brandName) || DEFAULT_SETTINGS.brandName;
  let logoBase64: string | null = null;
  if (brand.style === 'corporate' && brand.logo) {
    try {
      const logo = await database
        .prepare('SELECT data FROM "workspaceLogos" WHERE "ownerId"=$1 AND hash=$2')
        .bind(row.ownerId, brand.logo.hash)
        .first<{ data: string }>();
      logoBase64 = logo?.data ?? null;
    } catch (error) {
      if (!missingTable(error)) throw error;
    }
  }
  return { workspaceId: row.id, name, brand, logoBase64 };
}

/** The brand of the workspace an owner key belongs to (emails are queued per owner). */
export function workspaceBrandByOwner(database: Database, ownerId: string) {
  return ownerId ? read(database, 'o."ownerId"', ownerId) : Promise.resolve(null);
}

/** The brand of a workspace by its address (`/w/<id>`), for the sign-in page. */
export function workspaceBrandById(database: Database, workspaceId: string) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(workspaceId)
    ? read(database, 'o.id', workspaceId)
    : Promise.resolve(null);
}
