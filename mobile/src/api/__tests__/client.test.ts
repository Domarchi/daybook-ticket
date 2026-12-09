import { z } from 'zod';

import { ApiError, NetworkError, createApi } from '../client';

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

describe('createApi', () => {
  it('pide con la cookie de sesión, sin credenciales del entorno y sin seguir redirecciones', async () => {
    const fetchMock = jest.fn(async () => answer(200, { ok: true }));
    const api = createApi({
      baseUrl: 'https://ticket.example',
      cookie: () => 'daybook.session_token=abc',
      fetch: fetchMock,
    });
    const result = await api.request('/api/tickets', { schema: z.object({ ok: z.boolean() }) });
    expect(result.data).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://ticket.example/api/tickets');
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    expect((init.headers as Record<string, string>).cookie).toBe('daybook.session_token=abc');
  });

  it('manda JSON en las mutaciones', async () => {
    const fetchMock = jest.fn(async () => answer(201, { id: 7 }));
    const api = createApi({ baseUrl: 'https://ticket.example', fetch: fetchMock });
    await api.request('/api/tickets', { method: 'POST', body: { title: 'Hola' } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"title":"Hola"}');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
  });

  it('nunca manda la sesión a otra dirección', async () => {
    const api = createApi({ baseUrl: 'https://ticket.example', fetch: jest.fn() });
    await expect(api.request('https://otro.example/api')).rejects.toThrow('relativa');
    await expect(api.request('//otro.example/api')).rejects.toThrow('relativa');
  });

  it('entrega el mensaje del servidor cuando rechaza', async () => {
    const api = createApi({
      baseUrl: 'https://ticket.example',
      fetch: async () => answer(401, { error: 'Inicia sesión para continuar.' }),
    });
    await expect(api.request('/api/tickets')).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      message: 'Inicia sesión para continuar.',
    });
  });

  it('no confía en una respuesta con otra forma', async () => {
    const api = createApi({ baseUrl: 'https://ticket.example', fetch: async () => answer(200, { ok: 'sí' }) });
    await expect(api.request('/api/x', { schema: z.object({ ok: z.boolean() }) })).rejects.toBeInstanceOf(ApiError);
  });

  it('usa ETag: un 304 no trae datos', async () => {
    const fetchMock = jest.fn(async () => new Response(null, { status: 304, headers: { etag: '"v2"' } }));
    const api = createApi({ baseUrl: 'https://ticket.example', fetch: fetchMock });
    const result = await api.request('/api/tickets/updates', { etag: '"v2"' });
    expect(result).toEqual({ data: null, etag: '"v2"', status: 304 });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['if-none-match']).toBe('"v2"');
  });

  it('distingue la falta de conexión de un rechazo del servidor', async () => {
    const api = createApi({
      baseUrl: 'https://ticket.example',
      fetch: async () => {
        throw new TypeError('Network request failed');
      },
    });
    await expect(api.request('/api/tickets')).rejects.toBeInstanceOf(NetworkError);
  });
});
