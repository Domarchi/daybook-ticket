import { applySetCookie, cookieHeader, parseJar, splitSetCookie } from '../cookies';

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);

describe('splitSetCookie', () => {
  it('separa varias cookies sin partir la fecha de Expires', () => {
    const header =
      'daybook.session_token=abc.def; Path=/; Expires=Fri, 11 Dec 2026 12:00:00 GMT; HttpOnly, daybook.two_factor=; Max-Age=0; Path=/';
    expect(splitSetCookie(header)).toEqual([
      'daybook.session_token=abc.def; Path=/; Expires=Fri, 11 Dec 2026 12:00:00 GMT; HttpOnly',
      'daybook.two_factor=; Max-Age=0; Path=/',
    ]);
  });
});

describe('applySetCookie', () => {
  it('guarda la sesión con su vencimiento', () => {
    const jar = applySetCookie(
      {},
      '__Secure-daybook.session_token=abc%3D; Max-Age=604800; Path=/; HttpOnly; Secure',
      NOW,
    );
    expect(jar).toEqual({ '__Secure-daybook.session_token': { value: 'abc%3D', expiresAt: NOW + 604800_000 } });
    expect(cookieHeader(jar, NOW)).toBe('__Secure-daybook.session_token=abc%3D');
  });

  it('borra una cookie que el servidor vacía o vence', () => {
    const jar = { 'daybook.two_factor': { value: 'x', expiresAt: null }, keep: { value: '1', expiresAt: null } };
    expect(applySetCookie(jar, 'daybook.two_factor=; Max-Age=0; Path=/', NOW)).toEqual({ keep: jar.keep });
    expect(applySetCookie(jar, 'keep=2; Expires=Thu, 01 Jan 1970 00:00:00 GMT', NOW)).toEqual({
      'daybook.two_factor': jar['daybook.two_factor'],
    });
  });

  it('Max-Age manda sobre Expires y un encabezado vacío no cambia nada', () => {
    const jar = applySetCookie({}, 'a=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=60', NOW);
    expect(jar.a.expiresAt).toBe(NOW + 60_000);
    expect(applySetCookie(jar, null, NOW)).toBe(jar);
  });
});

describe('cookieHeader', () => {
  it('no manda cookies vencidas', () => {
    const jar = { old: { value: '1', expiresAt: NOW - 1 }, live: { value: '2', expiresAt: NOW + 1 } };
    expect(cookieHeader(jar, NOW)).toBe('live=2');
    expect(cookieHeader({ old: jar.old }, NOW)).toBeNull();
  });
});

describe('parseJar', () => {
  it('vuelve a leer lo guardado y descarta lo que no es un frasco de cookies', () => {
    const jar = { a: { value: '1', expiresAt: null } };
    expect(parseJar(JSON.stringify(jar))).toEqual(jar);
    expect(parseJar('no es json')).toEqual({});
    expect(parseJar('[1,2]')).toEqual({});
    expect(parseJar(JSON.stringify({ a: { value: 7 }, b: 'x' }))).toEqual({});
    expect(parseJar(null)).toEqual({});
  });
});
