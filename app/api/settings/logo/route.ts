import { requireAccess } from '@/lib/access';
import { readLogo } from '@/lib/brand-logo-store';
import { ApiError, handle } from '@/lib/server';

/**
 * Marca por empresa: the workspace's logo, for everyone who belongs to it (team and clients). It is always the PNG
 * the server checked when an administrator saved it (app/api/settings/route.ts), never a file as it was uploaded.
 * With `?v=<hash>` the answer is cached for good: a new logo has a new hash, so a new address.
 */
export async function GET(request: Request) {
  return handle(async () => {
    const access = await requireAccess(request);
    const logo = await readLogo(access.ownerId);
    if (!logo) throw new ApiError(404, 'Este espacio no tiene logo.');
    const etag = `"${logo.hash}"`;
    const headers = {
      'Cache-Control':
        new URL(request.url).searchParams.get('v') === logo.hash
          ? 'private, max-age=31536000, immutable'
          : 'private, no-cache',
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    };
    if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
    const body = Buffer.from(logo.data, 'base64');
    return new Response(body, {
      headers: { ...headers, 'Content-Type': 'image/png', 'Content-Length': String(body.length) },
    });
  });
}
