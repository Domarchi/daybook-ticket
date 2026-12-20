import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AccessContext } from './access';
import { inspectLogo, LogoError } from './brand-logo';
import { ApiError, db } from './server';
import type { BrandLogo } from './types';

/** Migration 0021 not applied yet: the table is missing. Everything else keeps working without logos. */
const missingTable = (error: unknown) => (error as { code?: string } | null)?.code === '42P01';

/** Stores the workspace's logo (one per workspace) on the settings transaction and returns what the brand keeps of it. */
export async function saveLogo(
  tx: PoolClient,
  access: Pick<AccessContext, 'ownerId' | 'member'>,
  base64: string,
): Promise<BrandLogo> {
  let facts;
  try {
    facts = inspectLogo(base64);
  } catch (error) {
    if (error instanceof LogoError) throw new ApiError(400, error.message);
    throw error;
  }
  const hash = createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
  const now = new Date().toISOString();
  try {
    await tx.query(
      `INSERT INTO "workspaceLogos" ("ownerId",data,bytes,width,height,hash,"updatedBy","createdAt","updatedAt")
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) ON CONFLICT ("ownerId") DO UPDATE
      SET data=EXCLUDED.data,bytes=EXCLUDED.bytes,width=EXCLUDED.width,height=EXCLUDED.height,hash=EXCLUDED.hash,
      "updatedBy"=EXCLUDED."updatedBy","updatedAt"=EXCLUDED."updatedAt"`,
      [access.ownerId, base64, facts.bytes, facts.width, facts.height, hash, access.member.id, now],
    );
  } catch (error) {
    if (missingTable(error)) throw new ApiError(503, 'Los logos todavía no están disponibles. Intenta más tarde.');
    throw error;
  }
  return { hash, width: facts.width, height: facts.height };
}

/** Removes the workspace's logo, if it had one. */
export async function removeLogo(tx: PoolClient, ownerId: string): Promise<null> {
  try {
    // A savepoint, so a missing table (nothing to remove) does not abort the settings transaction.
    await tx.query('SAVEPOINT remove_logo');
    await tx.query('DELETE FROM "workspaceLogos" WHERE "ownerId"=$1', [ownerId]);
    await tx.query('RELEASE SAVEPOINT remove_logo');
  } catch (error) {
    if (!missingTable(error)) throw error;
    await tx.query('ROLLBACK TO SAVEPOINT remove_logo');
  }
  return null;
}

/** The PNG of the workspace's logo, or null when it has none. */
export async function readLogo(ownerId: string): Promise<{ data: string; hash: string } | null> {
  try {
    return await db()
      .prepare('SELECT data, hash FROM "workspaceLogos" WHERE "ownerId" = $1')
      .bind(ownerId)
      .first<{ data: string; hash: string }>();
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}
