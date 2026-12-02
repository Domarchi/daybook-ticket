import type { BetterAuthOptions } from 'better-auth';
import { logEvent } from './log';

/**
 * Better Auth's messages and error payloads can carry SQL parameters, session tokens, reset links and emails, so
 * none of them is ever written out. What is logged is one fixed category, chosen by matching the message against
 * the list below, plus an error code when it has the shape of a database, network or Better Auth code. Both are
 * values from a closed set or a strict pattern: no free text from the provider reaches the log.
 */
const CATEGORIES: [category: string, pattern: RegExp][] = [
  ['database', /unable to query your database|failed to create session|secondary storage|adapter|transaction/i],
  ['configuration', /misconfiguration|BETTER_AUTH_SECRET|current secret|base url|baseURL|not implemented|is missing/i],
  ['rate_limit', /rate limit/i],
  ['password_policy', /^password is too (short|long)/i],
  [
    'credentials',
    /^(invalid password|password not found|user not found|username or password not found|credential account not found|reset password: user not found)/i,
  ],
  ['verification', /verification|otp|totp|code not found/i],
  ['cookie', /cookie/i],
  ['oauth', /oauth|provider|id token/i],
  ['email', /email/i],
  ['background_task', /background task/i],
  ['access_control', /access control|role/i],
];

/** A database SQLSTATE (57P01), a Node network code (ECONNRESET) or a Better Auth code (INVALID_TOKEN). */
const SAFE_CODE = /^(?:[0-9A-Z]{5}|E[A-Z]{2,24}|[A-Z][A-Z_]{2,63})$/;

export function authLogCategory(message: unknown): string {
  if (typeof message !== 'string') return 'other';
  return CATEGORIES.find(([, pattern]) => pattern.test(message))?.[0] ?? 'other';
}

/** Reads `code` only when it is a plain data property: a getter on a provider object is never run. */
export function authLogCode(args: unknown[]): string | undefined {
  for (const value of args) {
    if (!value || typeof value !== 'object') continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, 'code');
    if (descriptor && 'value' in descriptor && typeof descriptor.value === 'string' && SAFE_CODE.test(descriptor.value))
      return descriptor.value;
  }
  return undefined;
}

export const safeAuthLogger: NonNullable<BetterAuthOptions['logger']> = {
  level: 'warn',
  disableColors: true,
  log(level, message, ...args) {
    if (level !== 'error' && level !== 'warn') return;
    let category = 'other',
      code: string | undefined;
    try {
      category = authLogCategory(message);
      code = authLogCode(args);
    } catch {
      /* A hostile payload only costs the detail, never the line itself. */
    }
    logEvent(level, level === 'error' ? 'auth_error' : 'auth_warning', { category, code });
  },
};
