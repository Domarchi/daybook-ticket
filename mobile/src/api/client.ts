import type { ZodType } from 'zod';

/** What the server answered when it refused: its status and its own message in Spanish. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The phone could not reach Daybook at all (no signal, timeout). The request may be retried. */
export class NetworkError extends Error {
  constructor(message = 'No hay conexión con Daybook. Revisa tu señal e inténtalo de nuevo.') {
    super(message);
    this.name = 'NetworkError';
  }
}

export type ApiOptions = {
  /** Origin of Daybook Ticket, e.g. `https://ticket.example`. */
  baseUrl: string;
  /** Session cookie header kept in the phone's secure storage; null while signed out. */
  cookie?: () => string | null | Promise<string | null>;
  /** Receives every `Set-Cookie` the server sends, so a renewed session is kept. */
  onSetCookie?: (header: string) => void | Promise<void>;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

export type RequestOptions<T> = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Validates the answer: the app never trusts a shape it did not check. */
  schema?: ZodType<T>;
  /** Value for `If-None-Match`; a 304 answer resolves to `null`. */
  etag?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

export type ApiResult<T> = { data: T | null; etag: string | null; status: number };

const UNEXPECTED = 'Daybook respondió algo inesperado. Inténtalo de nuevo.';

/**
 * Small typed client for the Daybook Ticket HTTP API. Paths are always relative to the configured origin, so a
 * value coming from the server can never send the session to another host.
 */
export function createApi(options: ApiOptions) {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;

  async function request<T>(path: string, init: RequestOptions<T> = {}): Promise<ApiResult<T>> {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error(`La ruta debe ser relativa al sitio: ${path}`);
    // `Origin` is how the server tells its own pages from another site's (CSRF). The app is not a browser and holds
    // its session in the phone's keystore, so it states the site it talks to: the only origin it ever uses.
    const headers: Record<string, string> = { accept: 'application/json', origin: options.baseUrl, ...init.headers };
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    if (init.etag) headers['if-none-match'] = init.etag;
    const cookie = await options.cookie?.();
    if (cookie) headers.cookie = cookie;

    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    const abort = () => timeout.abort();
    init.signal?.addEventListener('abort', abort);
    let response: Response;
    try {
      response = await doFetch(options.baseUrl + path, {
        method: init.method ?? 'GET',
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        credentials: 'omit',
        redirect: 'error',
        signal: timeout.signal,
      });
    } catch {
      throw new NetworkError();
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', abort);
    }

    const setCookie = response.headers.get('set-cookie');
    if (setCookie) await options.onSetCookie?.(setCookie);
    const etag = response.headers.get('etag');
    if (response.status === 304) return { data: null, etag, status: 304 };

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const message =
        payload && typeof payload === 'object' && typeof (payload as { error?: unknown }).error === 'string'
          ? (payload as { error: string }).error
          : payload && typeof payload === 'object' && typeof (payload as { message?: unknown }).message === 'string'
            ? (payload as { message: string }).message
            : UNEXPECTED;
      throw new ApiError(response.status, message);
    }
    if (!init.schema) return { data: payload as T, etag, status: response.status };
    const parsed = init.schema.safeParse(payload);
    if (!parsed.success) throw new ApiError(response.status, UNEXPECTED);
    return { data: parsed.data, etag, status: response.status };
  }

  /**
   * What an image view needs to load a private file of Daybook: the address and the session headers. Like
   * `request`, only paths on the configured site are accepted, so the session never travels to another host.
   */
  async function source(path: string): Promise<{ uri: string; headers: Record<string, string> }> {
    if (!path.startsWith('/') || path.startsWith('//')) throw new Error(`La ruta debe ser relativa al sitio: ${path}`);
    const headers: Record<string, string> = { origin: options.baseUrl };
    const cookie = await options.cookie?.();
    if (cookie) headers.cookie = cookie;
    return { uri: options.baseUrl + path, headers };
  }

  return { request, source };
}

export type Api = ReturnType<typeof createApi>;
