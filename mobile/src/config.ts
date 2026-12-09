/**
 * Where the app finds Daybook Ticket. `EXPO_PUBLIC_DAYBOOK_URL` is public by design (it ends up inside the app):
 * it is an address, never a secret. Only https is accepted, except a local server while developing.
 */
export function parseSiteUrl(value: string | undefined): string {
  const raw = (value ?? '').trim().replace(/\/+$/, '');
  if (!raw) throw new Error('Falta EXPO_PUBLIC_DAYBOOK_URL: la dirección de Daybook Ticket.');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('EXPO_PUBLIC_DAYBOOK_URL no es una dirección válida.');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '10.0.2.2';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    throw new Error('EXPO_PUBLIC_DAYBOOK_URL debe usar https.');
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password)
    throw new Error('EXPO_PUBLIC_DAYBOOK_URL debe ser solo el origen, sin ruta ni credenciales.');
  return url.origin;
}

export function siteUrl(): string {
  return parseSiteUrl(process.env.EXPO_PUBLIC_DAYBOOK_URL);
}
