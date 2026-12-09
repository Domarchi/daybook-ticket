import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { applySetCookie, cookieHeader, parseJar, type CookieJar } from './cookies';

const KEY = 'daybook.session';

/** Where the jar is kept. The phone's keystore on Android and iPhone; memory only in the browser preview. */
export type JarStorage = {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
};

export function secureStorage(): JarStorage {
  if (Platform.OS === 'web') {
    let memory: string | null = null;
    return {
      read: async () => memory,
      write: async value => {
        memory = value;
      },
      clear: async () => {
        memory = null;
      },
    };
  }
  return {
    read: () => SecureStore.getItemAsync(KEY),
    write: value => SecureStore.setItemAsync(KEY, value),
    clear: () => SecureStore.deleteItemAsync(KEY),
  };
}

/** The session cookies in memory, mirrored to secure storage on every change. */
export function createSessionStore(storage: JarStorage = secureStorage()) {
  let jar: CookieJar = {};
  let loaded = false;

  async function load() {
    if (loaded) return;
    try {
      jar = parseJar(await storage.read());
    } catch {
      jar = {};
    }
    loaded = true;
  }

  return {
    load,
    async header(): Promise<string | null> {
      await load();
      return cookieHeader(jar);
    },
    async accept(setCookie: string | null): Promise<void> {
      if (!setCookie) return;
      await load();
      jar = applySetCookie(jar, setCookie);
      if (Object.keys(jar).length) await storage.write(JSON.stringify(jar));
      else await storage.clear();
    },
    async clear(): Promise<void> {
      jar = {};
      loaded = true;
      await storage.clear();
    },
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
