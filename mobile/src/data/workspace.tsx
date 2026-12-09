import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { ApiError, type ApiResult, type RequestOptions } from '@/api/client';
import { useSession, workspacePath } from '@/session';

import { feedSchema, workspaceSchema, type WorkspaceData } from './schemas';

/** How often the app asks for news while it is open. The server answers 304 when nothing changed. */
const POLL_MS = 15_000;
const MAX_BACKOFF_MS = 120_000;

type WorkspaceValue = {
  /** Null until the first load finishes. */
  data: WorkspaceData | null;
  /** Why the first load failed, in the person's words. */
  error: string | null;
  /** The last check could not reach Daybook; what is on screen may be out of date. */
  offline: boolean;
  /** Grows every time the tickets or alerts change, so lists know when to ask again. */
  revision: number;
  /** Calls an endpoint of the current space. */
  request<T>(path: string, init?: RequestOptions<T>): Promise<ApiResult<T>>;
  /** Reloads everything now (pull to refresh, or after the person changes something). */
  refresh(): Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { state, api, retry } = useSession();
  const workspaceId = state.status === 'signed-in' ? state.workspace.id : null;
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [revision, setRevision] = useState(0);
  const etag = useRef<string | null>(null);
  const failures = useRef(0);
  /** Whether the full workspace has arrived. Until then every check is a full load, never a «what changed?». */
  const loaded = useRef(false);
  /** The last check failed: when the next one works, screens that showed an error ask again. */
  const wasOffline = useRef(false);

  const request = useCallback(
    <T,>(path: string, init?: RequestOptions<T>) => {
      if (!workspaceId) return Promise.reject(new Error('No hay un espacio abierto.'));
      return api.request<T>(workspacePath(path, workspaceId), init);
    },
    [api, workspaceId],
  );

  /** A refused session (expired, access removed, space paused) sends the person back to the entry screen. */
  const handleFailure = useCallback(
    async (cause: unknown, firstLoad: boolean) => {
      if (cause instanceof ApiError && [401, 403, 423].includes(cause.status)) {
        await retry();
        return;
      }
      failures.current += 1;
      wasOffline.current = true;
      // 428: the space asks for two-step verification, which is set up on the web, not here.
      const needsSecurity = cause instanceof ApiError && cause.status === 428;
      setOffline(!needsSecurity);
      if (firstLoad)
        setError(
          needsSecurity
            ? 'Tu espacio exige verificación en dos pasos. Actívala desde la web y vuelve a entrar.'
            : cause instanceof Error
              ? cause.message
              : 'No pudimos cargar tus datos.',
        );
    },
    [retry],
  );

  const load = useCallback(async () => {
    try {
      const result = await request('/api/workspace', { schema: workspaceSchema });
      if (!result.data) return;
      etag.current = null;
      failures.current = 0;
      loaded.current = true;
      setData(result.data);
      setError(null);
      setOffline(false);
      setRevision(value => value + 1);
    } catch (cause) {
      await handleFailure(cause, true);
    }
  }, [request, handleFailure]);

  const poll = useCallback(async () => {
    try {
      const result = await request('/api/tickets/updates', { schema: feedSchema, etag: etag.current ?? undefined });
      failures.current = 0;
      setOffline(false);
      if (wasOffline.current) {
        wasOffline.current = false;
        setRevision(value => value + 1);
      }
      if (result.etag) etag.current = result.etag;
      const feed = result.data;
      if (!feed) return;
      let reload = false;
      setData(current => {
        if (!current) return current;
        const before = current.viewer;
        // A different person or different permissions means everything on screen may be wrong: start over.
        reload =
          before.id !== feed.viewer.id ||
          before.role !== feed.viewer.role ||
          before.customerCompanyId !== feed.viewer.customerCompanyId;
        return { ...current, ...feed };
      });
      setRevision(value => value + 1);
      if (reload) await load();
    } catch (cause) {
      await handleFailure(cause, false);
    }
  }, [request, handleFailure, load]);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    loaded.current = false;
    // Android can report «active» again before the first load ends; asking only for changes then would leave the
    // screen empty for good, so a check is a full load until the workspace is here.
    const check = () => (loaded.current ? poll() : load());
    const schedule = () => {
      clearTimeout(timer);
      if (!active || AppState.currentState !== 'active') return;
      const wait = Math.min(POLL_MS * 2 ** Math.min(failures.current, 3), MAX_BACKOFF_MS);
      timer = setTimeout(() => void check().finally(schedule), wait);
    };
    // The first load starts right after this effect, like every later check: from a timer.
    timer = setTimeout(() => void check().finally(schedule), 0);
    // Nothing is asked while the app is in the background; coming back asks at once.
    const subscription = AppState.addEventListener('change', next => {
      clearTimeout(timer);
      if (next === 'active') void check().finally(schedule);
    });
    return () => {
      active = false;
      clearTimeout(timer);
      subscription.remove();
    };
  }, [workspaceId, load, poll]);

  const value = useMemo<WorkspaceValue>(
    () => ({ data, error, offline, revision, request, refresh: load }),
    [data, error, offline, revision, request, load],
  );
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace debe usarse dentro de WorkspaceProvider.');
  return value;
}
