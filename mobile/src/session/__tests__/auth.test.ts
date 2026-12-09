import { createApi } from '@/api/client';

import { createAuth, isStaff, workspacePath } from '../auth';
import { createSessionStore, type JarStorage } from '../store';

function memory(): JarStorage & { value: string | null } {
  const box = {
    value: null as string | null,
    read: async () => box.value,
    write: async (value: string) => {
      box.value = value;
    },
    clear: async () => {
      box.value = null;
    },
  };
  return box;
}

type Call = { path: string; method: string; headers: Record<string, string>; body: unknown };

/** A fake Daybook: the same routes, cookies and refusals the real server gives for sign-in. */
function fakeServer(options: { mfa?: boolean } = {}) {
  const calls: Call[] = [];
  const fetchMock = async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace('https://ticket.example', '');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method: init?.method ?? 'GET', headers, body });
    const json = (status: number, data: unknown, setCookie?: string) =>
      new Response(JSON.stringify(data), { status, headers: setCookie ? { 'set-cookie': setCookie } : {} });
    const signedIn = (headers.cookie ?? '').includes('daybook.session_token=ok');
    if (path === '/api/auth/sign-in/email') {
      if (body.password !== 'correct horse battery') return json(401, { message: 'Invalid email or password' });
      return options.mfa
        ? json(200, { twoFactorRedirect: true }, 'daybook.two_factor=pending; Max-Age=300; Path=/')
        : json(200, { user: { id: 'u1' } }, 'daybook.session_token=ok; Max-Age=604800; Path=/; HttpOnly');
    }
    if (path === '/api/auth/two-factor/verify-totp') {
      if (!(headers.cookie ?? '').includes('daybook.two_factor=pending')) return json(401, { message: 'no cookie' });
      return body.code === '123456'
        ? json(
            200,
            { user: { id: 'u1' } },
            'daybook.session_token=ok; Max-Age=604800; Path=/, daybook.two_factor=; Max-Age=0; Path=/',
          )
        : json(401, { message: 'Invalid code' });
    }
    if (path === '/api/auth/get-session')
      return json(200, signedIn ? { user: { id: 'u1', name: 'Rosa Fuentes', email: 'rosa@example.test' } } : null);
    if (path === '/api/workspaces')
      return signedIn
        ? json(200, {
            workspaces: [
              { id: 'daybook', name: 'Soporte', brandName: 'Andes', role: 'client', memberId: 'm1', state: 'active' },
            ],
            operator: false,
          })
        : json(401, { error: 'Inicia sesión para continuar.' });
    if (path === '/api/auth/sign-out') return json(200, { success: true }, 'daybook.session_token=; Max-Age=0; Path=/');
    return json(404, { error: 'Ruta no disponible.' });
  };
  return { calls, fetchMock: fetchMock as typeof fetch };
}

function setup(options: { mfa?: boolean } = {}) {
  const server = fakeServer(options);
  const storage = memory();
  const store = createSessionStore(storage);
  const api = createApi({
    baseUrl: 'https://ticket.example',
    fetch: server.fetchMock,
    cookie: () => store.header(),
    onSetCookie: header => store.accept(header),
  });
  return { ...server, storage, store, auth: createAuth(api) };
}

describe('inicio de sesión', () => {
  it('entra, guarda la sesión en el almacenamiento seguro y la usa en las siguientes peticiones', async () => {
    const { auth, calls, storage } = setup();
    expect(await auth.signIn(' Rosa@Example.test ', 'correct horse battery')).toEqual({ step: 'done' });
    expect(calls[0].body).toEqual({ email: 'rosa@example.test', password: 'correct horse battery' });
    expect(calls[0].headers.origin).toBe('https://ticket.example');
    expect(storage.value).toContain('daybook.session_token');
    expect(await auth.identity()).toEqual({ name: 'Rosa Fuentes', email: 'rosa@example.test' });
    expect((await auth.workspaces())[0]).toMatchObject({ id: 'daybook', role: 'client' });
  });

  it('con una contraseña mala no revela nada y no guarda sesión', async () => {
    const { auth, storage } = setup();
    await expect(auth.signIn('rosa@example.test', 'mala')).rejects.toThrow('Revisa tu correo y contraseña');
    expect(storage.value).toBeNull();
    expect(await auth.identity()).toBeNull();
  });

  it('pide el segundo factor y solo entra con el código correcto', async () => {
    const { auth, storage } = setup({ mfa: true });
    expect(await auth.signIn('rosa@example.test', 'correct horse battery')).toEqual({ step: 'second-factor' });
    expect(await auth.identity()).toBeNull();
    await expect(auth.verifySecondFactor('000000', 'totp')).rejects.toThrow('El código no es válido');
    await auth.verifySecondFactor('123 456', 'totp');
    expect(await auth.identity()).toMatchObject({ email: 'rosa@example.test' });
    expect(storage.value).not.toContain('two_factor');
  });

  it('al cerrar sesión el teléfono olvida la cookie', async () => {
    const { auth, store, storage } = setup();
    await auth.signIn('rosa@example.test', 'correct horse battery');
    await auth.signOut();
    expect(storage.value).toBeNull();
    expect(await store.header()).toBeNull();
  });
});

describe('workspacePath', () => {
  it('prefija los espacios que no son el principal y nunca las rutas de la cuenta', () => {
    expect(workspacePath('/api/tickets', 'daybook')).toBe('/api/tickets');
    expect(workspacePath('/api/tickets?x=1', 'acme-1')).toBe('/api/workspaces/acme-1/tickets?x=1');
    expect(workspacePath('/api/auth/sign-out', 'acme-1')).toBe('/api/auth/sign-out');
    expect(workspacePath('/api/workspaces', 'acme-1')).toBe('/api/workspaces');
    expect(() => workspacePath('/api/tickets', '../otro')).toThrow('no válido');
  });
});

it('isStaff: solo el cliente no atiende tickets', () => {
  expect(isStaff('client')).toBe(false);
  expect(['owner', 'admin', 'agent'].every(role => isStaff(role as 'owner'))).toBe(true);
});
