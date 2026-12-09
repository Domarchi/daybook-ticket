/**
 * The session lives in cookies the server sets. A phone has no browser cookie store the app can trust, so the app
 * keeps its own small jar in the phone's secure storage and sends it explicitly.
 */
export type StoredCookie = { value: string; expiresAt: number | null };
export type CookieJar = Record<string, StoredCookie>;

/**
 * Splits a combined `Set-Cookie` header. Fetch joins several cookies with commas, and `Expires` dates contain a
 * comma too, so a cookie only starts where `name=` follows the comma.
 */
export function splitSetCookie(header: string): string[] {
  return header
    .split(/,(?=\s*[^;,=\s]+=)/)
    .map(part => part.trim())
    .filter(Boolean);
}

/** Applies a response's `Set-Cookie` to the jar and returns a new jar. Expired or emptied cookies are removed. */
export function applySetCookie(jar: CookieJar, header: string | null, now = Date.now()): CookieJar {
  if (!header) return jar;
  const next: CookieJar = { ...jar };
  for (const cookie of splitSetCookie(header)) {
    const [pair, ...attributes] = cookie.split(';').map(part => part.trim());
    const equals = pair.indexOf('=');
    if (equals < 1) continue;
    const name = pair.slice(0, equals);
    const value = pair.slice(equals + 1);
    let expiresAt: number | null = null;
    for (const attribute of attributes) {
      const [rawKey, ...rest] = attribute.split('=');
      const key = rawKey.toLowerCase();
      const attributeValue = rest.join('=');
      if (key === 'max-age') {
        const seconds = Number(attributeValue);
        if (Number.isFinite(seconds)) expiresAt = now + seconds * 1000;
      } else if (key === 'expires' && expiresAt === null) {
        const time = Date.parse(attributeValue);
        if (Number.isFinite(time)) expiresAt = time;
      }
    }
    if (!value || (expiresAt !== null && expiresAt <= now)) delete next[name];
    else next[name] = { value, expiresAt };
  }
  return next;
}

/** The `Cookie` header for a request, or null when the jar holds nothing valid. */
export function cookieHeader(jar: CookieJar, now = Date.now()): string | null {
  const pairs = Object.entries(jar)
    .filter(([, cookie]) => cookie.expiresAt === null || cookie.expiresAt > now)
    .map(([name, cookie]) => `${name}=${cookie.value}`);
  return pairs.length ? pairs.join('; ') : null;
}

/** Reads a jar back from storage. Anything that is not a jar becomes an empty one: the person signs in again. */
export function parseJar(raw: string | null): CookieJar {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const jar: CookieJar = {};
    for (const [name, cookie] of Object.entries(value as Record<string, unknown>)) {
      if (!cookie || typeof cookie !== 'object') continue;
      const { value: cookieValue, expiresAt } = cookie as { value?: unknown; expiresAt?: unknown };
      if (typeof cookieValue !== 'string') continue;
      jar[name] = { value: cookieValue, expiresAt: typeof expiresAt === 'number' ? expiresAt : null };
    }
    return jar;
  } catch {
    return {};
  }
}
