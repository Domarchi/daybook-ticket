import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The contract between the Centro de control and each Daybook app (Ticket, Parte Diario, Travel).
 *
 * Every call to an app's /api/control/* carries three headers. The app recomputes the signature with its own copy
 * of the key and refuses the call when it does not match, when the clock is more than five minutes off, or when the
 * nonce was already seen. The same file lives in each app (keep them byte for byte equal; the test vectors in
 * scripts/control-signature.test.ts must pass on both sides).
 *
 * canonical = "daybook-control-v1\n" + timestamp + "\n" + nonce + "\n" + METHOD + "\n" + path?query + "\n" + sha256hex(body)
 * signature = hex(HMAC-SHA256(key, canonical))
 */
export const CONTROL_SIGNATURE_VERSION = 'daybook-control-v1';
export const CONTROL_HEADERS = {
  timestamp: 'x-daybook-control-timestamp',
  nonce: 'x-daybook-control-nonce',
  signature: 'x-daybook-control-signature',
} as const;
/** Calls older or newer than this are refused; the nonce cache only needs to remember this long. */
export const CONTROL_MAX_SKEW_MS = 5 * 60 * 1000;
/** A key shorter than this is treated as missing: the integration stays off rather than run with a weak secret. */
export const CONTROL_MIN_KEY_LENGTH = 32;

const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function sha256Hex(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

export function canonicalControlRequest(input: {
  timestamp: string;
  nonce: string;
  method: string;
  pathWithQuery: string;
  body: string;
}): string {
  return [
    CONTROL_SIGNATURE_VERSION,
    input.timestamp,
    input.nonce,
    input.method.toUpperCase(),
    input.pathWithQuery,
    sha256Hex(input.body),
  ].join('\n');
}

export function signControlRequest(
  key: string,
  input: { timestamp: string; nonce: string; method: string; pathWithQuery: string; body: string },
): string {
  return createHmac('sha256', key).update(canonicalControlRequest(input), 'utf8').digest('hex');
}

export type ControlVerification =
  | { ok: true; nonce: string; timestamp: number }
  | { ok: false; reason: 'missing' | 'malformed' | 'stale' | 'bad_signature' };

/** Checks headers and signature. Nonce reuse is the caller's job (it needs a store); see rememberNonce. */
export function verifyControlRequest(
  key: string,
  input: {
    timestamp: string | null;
    nonce: string | null;
    signature: string | null;
    method: string;
    pathWithQuery: string;
    body: string;
  },
  now: number = Date.now(),
): ControlVerification {
  if (!input.timestamp || !input.nonce || !input.signature) return { ok: false, reason: 'missing' };
  if (
    !/^\d{10,16}$/.test(input.timestamp) ||
    !NONCE_PATTERN.test(input.nonce) ||
    !/^[a-f0-9]{64}$/.test(input.signature)
  )
    return { ok: false, reason: 'malformed' };
  const timestamp = Number(input.timestamp);
  if (Math.abs(now - timestamp) > CONTROL_MAX_SKEW_MS) return { ok: false, reason: 'stale' };
  const expected = Buffer.from(
    signControlRequest(key, {
      timestamp: input.timestamp,
      nonce: input.nonce,
      method: input.method,
      pathWithQuery: input.pathWithQuery,
      body: input.body,
    }),
    'hex',
  );
  const given = Buffer.from(input.signature, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, reason: 'bad_signature' };
  return { ok: true, nonce: input.nonce, timestamp };
}

/** Headers for one signed call. */
export function controlRequestHeaders(
  key: string,
  input: { method: string; pathWithQuery: string; body: string },
  now: number = Date.now(),
  nonce: string = crypto.randomUUID().replaceAll('-', ''),
): Record<string, string> {
  const timestamp = String(now);
  return {
    [CONTROL_HEADERS.timestamp]: timestamp,
    [CONTROL_HEADERS.nonce]: nonce,
    [CONTROL_HEADERS.signature]: signControlRequest(key, { ...input, timestamp, nonce }),
  };
}
