/**
 * Marca por empresa, outside the desk: who a workspace is (name, brand, logo) for the two places that show it
 * without a signed-in member on screen, the emails and the sign-in page. Server only.
 *
 * The logo (up to 200 KB) is read apart from the rest, and only once it is known that it will be shown: the
 * sign-in page answers anyone without a session, so it must cost the same whether a workspace has a picture or
 * not, unless its brand is actually on display (lib/login-brand.ts decides).
 */
import type { Database } from '../db/database';
import { normalizeBrand } from './brand-theme';
import { loginBrand, loginBrandShown, type LoginBrand } from './login-brand';
import { DEFAULT_SETTINGS, type BrandSettings } from './types';

export interface WorkspaceBrand {
  workspaceId: string;
  /** The company's name as the desk's bar shows it. */
  name: string;
  brand: BrandSettings;
  /** The stored PNG as base64, when the brand has a logo and its table exists. */
  logoBase64: string | null;
}

/** A workspace's identity before its logo is read: enough to decide whether the logo is needed at all. */
interface WorkspaceIdentity extends Omit<WorkspaceBrand, 'logoBase64'> {
  ownerId: string;
}

/** Migration 0021 not applied: the logo table is missing and the brand simply has no picture. */
const missingTable = (error: unknown) => (error as { code?: string } | null)?.code === '42P01';

async function readIdentity(
  database: Database,
  where: 'o."ownerId"' | 'o.id',
  value: string,
): Promise<WorkspaceIdentity | null> {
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
  return { workspaceId: row.id, ownerId: row.ownerId, name, brand };
}

/** The identity with its logo: only the corporate look shows one, so only then is it read. */
async function withLogo(database: Database, identity: WorkspaceIdentity): Promise<WorkspaceBrand> {
  const { ownerId, ...rest } = identity;
  let logoBase64: string | null = null;
  if (rest.brand.style === 'corporate' && rest.brand.logo) {
    try {
      const logo = await database
        .prepare('SELECT data FROM "workspaceLogos" WHERE "ownerId"=$1 AND hash=$2')
        .bind(ownerId, rest.brand.logo.hash)
        .first<{ data: string }>();
      logoBase64 = logo?.data ?? null;
    } catch (error) {
      if (!missingTable(error)) throw error;
    }
  }
  return { ...rest, logoBase64 };
}

const validWorkspaceId = (workspaceId: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(workspaceId);

/** The brand of the workspace an owner key belongs to (emails are queued per owner). */
export async function workspaceBrandByOwner(database: Database, ownerId: string): Promise<WorkspaceBrand | null> {
  const identity = ownerId ? await readIdentity(database, 'o."ownerId"', ownerId) : null;
  return identity ? withLogo(database, identity) : null;
}

/**
 * What the sign-in page shows of a company, reached through an invitation (by its owner) or through the
 * workspace's address (`/w/<id>`). The decision comes first; the logo is read only when the answer is yes.
 */
export async function loginCompany(
  database: Database,
  door: { via: 'invitation'; ownerId: string } | { via: 'address'; workspaceId: string },
): Promise<LoginBrand | null> {
  const identity =
    door.via === 'invitation'
      ? door.ownerId
        ? await readIdentity(database, 'o."ownerId"', door.ownerId)
        : null
      : validWorkspaceId(door.workspaceId)
        ? await readIdentity(database, 'o.id', door.workspaceId)
        : null;
  if (!identity || !loginBrandShown(identity, door.via)) return null;
  return loginBrand(await withLogo(database, identity), door.via);
}
