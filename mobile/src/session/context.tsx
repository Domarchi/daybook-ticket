import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { createApi, type Api } from '@/api/client';
import { siteUrl } from '@/config';

import { createAuth, type Auth, type Identity, type Workspace } from './auth';
import { createSessionStore, type SessionStore } from './store';

export type SessionState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'second-factor' }
  /** Signed in, but the account has no active space (e.g. access was removed). */
  | { status: 'no-workspace'; identity: Identity }
  | { status: 'signed-in'; identity: Identity; workspaces: Workspace[]; workspace: Workspace }
  /** The phone could not reach Daybook while restoring the session. */
  | { status: 'offline' };

type SessionValue = {
  state: SessionState;
  api: Api;
  signIn(email: string, password: string): Promise<void>;
  verifySecondFactor(code: string, kind: 'totp' | 'recovery'): Promise<void>;
  /** Creates the account of an invitation and opens it. */
  activate(token: string, email: string, password: string): Promise<void>;
  /** Sets a new password with an administrator's link; the person then signs in. */
  resetPassword(token: string, password: string): Promise<void>;
  cancelSecondFactor(): Promise<void>;
  chooseWorkspace(id: string): void;
  retry(): Promise<void>;
  signOut(): Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

export type SessionServices = { api: Api; auth: Auth; store: SessionStore };

/** Builds the real services: the configured site, the secure cookie store and the API client bound to both. */
export function createSessionServices(): SessionServices {
  const store = createSessionStore();
  const api = createApi({
    baseUrl: siteUrl(),
    cookie: () => store.header(),
    onSetCookie: header => store.accept(header),
  });
  return { api, auth: createAuth(api), store };
}

/** Works out where the person stands from what the phone has stored and what the server says. */
async function loadSession(auth: Auth, store: SessionStore): Promise<SessionState> {
  try {
    const identity = await auth.identity();
    if (!identity) {
      await store.clear();
      return { status: 'signed-out' };
    }
    const workspaces = await auth.workspaces();
    return workspaces.length
      ? { status: 'signed-in', identity, workspaces, workspace: workspaces[0] }
      : { status: 'no-workspace', identity };
  } catch {
    return { status: 'offline' };
  }
}

export function SessionProvider({ services, children }: { services: SessionServices; children: ReactNode }) {
  const { api, auth, store } = services;
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  const resolve = useCallback(async () => setState(await loadSession(auth, store)), [auth, store]);

  useEffect(() => {
    let active = true;
    void loadSession(auth, store).then(next => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, [auth, store]);

  const value = useMemo<SessionValue>(
    () => ({
      state,
      api,
      async signIn(email, password) {
        const result = await auth.signIn(email, password);
        if (result.step === 'second-factor') setState({ status: 'second-factor' });
        else await resolve();
      },
      async activate(token, email, password) {
        await auth.activate(token, email, password);
        await resolve();
      },
      async resetPassword(token, password) {
        await auth.resetPassword(token, password);
      },
      async verifySecondFactor(code, kind) {
        await auth.verifySecondFactor(code, kind);
        await resolve();
      },
      async cancelSecondFactor() {
        await store.clear();
        setState({ status: 'signed-out' });
      },
      chooseWorkspace(id) {
        setState(current => {
          if (current.status !== 'signed-in') return current;
          const workspace = current.workspaces.find(item => item.id === id);
          return workspace ? { ...current, workspace } : current;
        });
      },
      async retry() {
        setState({ status: 'loading' });
        await resolve();
      },
      async signOut() {
        await auth.signOut();
        await store.clear();
        setState({ status: 'signed-out' });
      },
    }),
    [state, api, auth, store, resolve],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession debe usarse dentro de SessionProvider.');
  return value;
}
