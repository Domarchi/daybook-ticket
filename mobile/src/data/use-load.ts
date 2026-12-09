import { useCallback, useEffect, useState } from 'react';

type Loaded<T> = { data: T | null; error: string | null; loading: boolean };

const message = (cause: unknown) => (cause instanceof Error ? cause.message : 'No pudimos cargar esta parte.');

/**
 * Loads something from the server and keeps the last good answer on screen while it asks again. `load` must be
 * stable (useCallback); `revision` asks again when the workspace reports changes.
 */
export function useLoad<T>(load: () => Promise<T>, revision = 0) {
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null, loading: true });

  useEffect(() => {
    let active = true;
    load().then(
      data => active && setState({ data, error: null, loading: false }),
      cause => active && setState(current => ({ data: current.data, error: message(cause), loading: false })),
    );
    return () => {
      active = false;
    };
  }, [load, revision]);

  const reload = useCallback(
    () =>
      load().then(
        data => setState({ data, error: null, loading: false }),
        cause => setState(current => ({ data: current.data, error: message(cause), loading: false })),
      ),
    [load],
  );

  return { ...state, reload };
}
