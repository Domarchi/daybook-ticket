import { CONTROL_HEADERS, CONTROL_MIN_KEY_LENGTH, verifyControlRequest } from './control-signature';

/**
 * The door of /api/control/*, the API the Daybook Centro de control calls (a separate app, Domarchi/daybook-control).
 * Pure apart from its injected dependencies, so the checks are tested without a database.
 *
 * - No DAYBOOK_CONTROL_KEY (or a short one): every route answers 404, as if it did not exist.
 * - Bad or missing signature, clock more than five minutes off, or a nonce already used: 401.
 * - Body over 64 KB: 413.
 * The routes then act with the authority of one administrator (DAYBOOK_CONTROL_MEMBER_ID, see lib/control-access.ts).
 */
export const CONTROL_MAX_BODY_BYTES = 64 * 1024;

/** What /api/control/ping announces, so the Centro knows which calls this Ticket answers. */
export const CONTROL_FEATURES = ['accounts', 'jobs', 'campaigns', 'companies', 'accounts.invite'] as const;

export type ControlEnvironment = { key: string; memberId: string };

export function controlEnvironment(env: NodeJS.ProcessEnv = process.env): ControlEnvironment | null {
  const key = env.DAYBOOK_CONTROL_KEY?.trim();
  const memberId = env.DAYBOOK_CONTROL_MEMBER_ID?.trim();
  if (!key || key.length < CONTROL_MIN_KEY_LENGTH || !memberId) return null;
  return { key, memberId };
}

export interface ControlGateDependencies {
  environment: ControlEnvironment | null;
  /** Records the nonce; false when it was already used (replay). */
  consumeNonce: (nonce: string, now: number) => Promise<boolean>;
  now?: () => number;
}

const HEADERS = { 'cache-control': 'private, no-store' };
export const controlReply = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });

class BodyTooLarge extends Error {}

async function readCappedText(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > CONTROL_MAX_BODY_BYTES) {
        await reader.cancel();
        throw new BodyTooLarge();
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

export type ControlGateResult =
  { ok: true; environment: ControlEnvironment; body: string; json: () => unknown } | { ok: false; response: Response };

export async function controlGate(request: Request, dependencies: ControlGateDependencies): Promise<ControlGateResult> {
  const environment = dependencies.environment;
  if (!environment) return { ok: false, response: controlReply({ error: 'No encontrado.' }, 404) };
  let body: string;
  try {
    body = await readCappedText(request);
  } catch (error) {
    if (error instanceof BodyTooLarge)
      return { ok: false, response: controlReply({ error: 'Demasiado grande.' }, 413) };
    throw error;
  }
  const url = new URL(request.url);
  const now = (dependencies.now || Date.now)();
  const verified = verifyControlRequest(
    environment.key,
    {
      timestamp: request.headers.get(CONTROL_HEADERS.timestamp),
      nonce: request.headers.get(CONTROL_HEADERS.nonce),
      signature: request.headers.get(CONTROL_HEADERS.signature),
      method: request.method,
      pathWithQuery: url.pathname + url.search,
      body,
    },
    now,
  );
  if (!verified.ok) return { ok: false, response: controlReply({ error: 'Firma no válida.' }, 401) };
  if (!(await dependencies.consumeNonce(verified.nonce, now)))
    return { ok: false, response: controlReply({ error: 'Llamada repetida.' }, 401) };
  return {
    ok: true,
    environment,
    body,
    json: () => {
      if (!body) return {};
      try {
        return JSON.parse(body);
      } catch {
        return undefined;
      }
    },
  };
}
