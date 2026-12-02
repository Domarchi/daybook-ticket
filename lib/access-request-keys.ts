import { createHash, randomBytes } from 'node:crypto';

/** Server only: the form key of registration by form (lib/access-request-model.ts). */
const KEY_PATTERN = /^dbf_[0-9a-f]{64}$/;

/** A new form key: shown once to the administrator, stored only as its SHA-256. */
export function generateIntakeKey(): { key: string; hash: string; hint: string } {
  const key = `dbf_${randomBytes(32).toString('hex')}`;
  return { key, hash: hashIntakeKey(key), hint: key.slice(-4) };
}
export function hashIntakeKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}
/** The key from `Authorization: Bearer dbf_…`, or null when the header is missing or malformed. */
export function bearerIntakeKey(header: string | null): string | null {
  const match = /^Bearer (\S+)$/.exec(header?.trim() ?? '');
  return match && KEY_PATTERN.test(match[1]) ? match[1] : null;
}
