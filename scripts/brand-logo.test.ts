// Marca por empresa (entrega 3): the company's logo. The server only stores a PNG it has checked, the brand never
// takes the logo's facts from the client, and the colours read from a logo become a sensible suggestion.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import {
  inspectLogo,
  LOGO_LIMITS,
  LOGO_MAX_BASE64,
  logoCanvasSize,
  LogoError,
  suggestBrandFromPixels,
} from '../lib/brand-logo';
import { CORPORATE_NEUTRAL, normalizeBrand } from '../lib/brand-theme';
import { brandSettingsSchema } from '../lib/server';
import { securityActionNeedsReauthentication } from '../lib/security-model';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  const length = Buffer.alloc(4),
    sum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, sum]);
}
/** A real, valid PNG of one flat colour. */
export function png(width: number, height: number, [r, g, b]: [number, number, number] = [29, 78, 216]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** RGBA pixels of `width`×`height` painted by `paint(x, y)` → [r, g, b, a]. */
function pixels(width: number, height: number, paint: (x: number, y: number) => number[]): number[] {
  const out: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out.push(...paint(x, y));
  return out;
}

test('a logo is a PNG within the limits; the server reads its size from the file itself', () => {
  assert.deepEqual(inspectLogo(png(320, 80).toString('base64')), {
    bytes: png(320, 80).length,
    width: 320,
    height: 80,
  });
  assert.equal(inspectLogo(png(LOGO_LIMITS.maxWidth, LOGO_LIMITS.maxHeight).toString('base64')).width, 640);
  assert.equal(inspectLogo(png(16, 16).toString('base64')).height, 16);
});

test('anything that is not such a PNG is refused with a message for the person', () => {
  const good = png(64, 64);
  const refused: [string, unknown][] = [
    ['nothing', undefined],
    ['empty', ''],
    ['not base64', '<svg onload=alert(1)>'],
    ['a data URL', `data:image/png;base64,${good.toString('base64')}`],
    [
      'an SVG',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64'),
    ],
    ['a JPEG', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80)]).toString('base64')],
    ['a PNG cut short', good.subarray(0, good.length - 6).toString('base64')],
    ['a PNG with a script after it', Buffer.concat([good, Buffer.from('<script>')]).toString('base64')],
    [
      'a PNG whose first chunk is not IHDR',
      Buffer.concat([good.subarray(0, 12), Buffer.from('tEXt'), good.subarray(16)]).toString('base64'),
    ],
    ['too small', png(8, 8).toString('base64')],
    ['too wide', png(LOGO_LIMITS.maxWidth + 1, 32).toString('base64')],
    ['too tall', png(32, LOGO_LIMITS.maxHeight + 1).toString('base64')],
    ['too heavy', 'A'.repeat(LOGO_MAX_BASE64 + 4)],
  ];
  for (const [name, value] of refused) assert.throws(() => inspectLogo(value), LogoError, name);
  // Within the text limit but over the byte limit is impossible by construction: the text limit is the byte limit.
  assert.equal(LOGO_MAX_BASE64, Math.ceil(LOGO_LIMITS.maxBytes / 3) * 4);
});

test('the browser draws the picture inside the box the server accepts, never enlarging it', () => {
  assert.deepEqual(logoCanvasSize(320, 80), { width: 320, height: 80 });
  assert.deepEqual(logoCanvasSize(2000, 500), { width: 640, height: 160 });
  assert.deepEqual(logoCanvasSize(1000, 1000), { width: 160, height: 160 });
  // Extreme shapes still give a PNG the server takes.
  for (const [width, height] of [
    [4000, 20],
    [20, 4000],
    [10, 10],
  ]) {
    const size = logoCanvasSize(width, height);
    assert.doesNotThrow(() => inspectLogo(png(size.width, size.height).toString('base64')), `${width}x${height}`);
  }
});

test('the suggestion takes the logo’s main colour, ignoring the background, and decides the bar and the name', () => {
  // A wide wordmark: orange letters on white.
  const wordmark = suggestBrandFromPixels(
    pixels(60, 20, (x, y) => (y > 5 && y < 15 && x % 3 ? [234, 88, 12, 255] : [255, 255, 255, 255])),
    60,
    20,
  );
  assert.equal(wordmark.colors.length, 1);
  assert.match(wordmark.color, /^#e[0-9a-f]5[0-9a-f]0[0-9a-f]$/);
  assert.equal(wordmark.showName, false, 'a wide logo already says the name');
  // White text does not read on that orange: the bar stays white.
  assert.equal(wordmark.bar, 'neutral');

  // A square symbol: mostly deep purple with a green corner, on transparent.
  const symbol = suggestBrandFromPixels(
    pixels(40, 40, (x, y) =>
      x < 4 || y < 4 ? [0, 0, 0, 0] : x > 24 && y > 24 ? [22, 163, 74, 255] : [91, 33, 182, 255],
    ),
    40,
    40,
  );
  assert.equal(symbol.color, '#5b21b6');
  assert.equal(symbol.colors.length, 2);
  assert.equal(symbol.showName, true, 'a symbol keeps the name next to it');
  assert.equal(symbol.bar, 'brand');

  // Black, white and grey logos have no colour: the neutral slate and a white bar.
  const mono = suggestBrandFromPixels(
    pixels(30, 30, (x, y) => ((x + y) % 2 ? [20, 20, 20, 255] : [128, 128, 128, 255])),
    30,
    30,
  );
  assert.deepEqual(mono.colors, []);
  assert.equal(mono.color, CORPORATE_NEUTRAL);
  assert.equal(mono.bar, 'neutral');
  // Nothing to read at all.
  assert.deepEqual(suggestBrandFromPixels([], 0, 0).colors, []);
});

test('the brand keeps only a checked hash and size of its logo, and the client cannot write them', () => {
  const hash = 'a'.repeat(64);
  assert.deepEqual(normalizeBrand({ logo: { hash, width: 320, height: 80, extra: 1 } }).logo, {
    hash,
    width: 320,
    height: 80,
  });
  for (const logo of [
    null,
    'x',
    { hash: 'short', width: 1, height: 1 },
    { hash, width: 0, height: 80 },
    { hash, width: '320', height: 80 },
  ])
    assert.equal(normalizeBrand({ logo }).logo, null);
  assert.equal(normalizeBrand({}).showName, true);
  assert.equal(normalizeBrand({ showName: false }).showName, false);
  // The form may send a new picture or null, and whether to show the name; never the stored facts.
  assert.equal(brandSettingsSchema.safeParse({ color: null, logoUpload: 'AAAA', showName: false }).success, true);
  assert.equal(brandSettingsSchema.safeParse({ color: null, logoUpload: null }).success, true);
  assert.equal(brandSettingsSchema.safeParse({ color: null, logo: { hash, width: 1, height: 1 } }).success, false);
  assert.equal(
    brandSettingsSchema.safeParse({ color: null, logoUpload: 'A'.repeat(LOGO_MAX_BASE64 + 1) }).success,
    false,
  );
});

test('saving a logo is the settings action (admin, recent password); reading it is for the workspace’s members', async () => {
  assert.equal(securityActionNeedsReauthentication('/api/settings', 'PATCH'), true);
  assert.equal(securityActionNeedsReauthentication('/api/workspaces/acme/settings', 'PATCH'), true);
  assert.equal(securityActionNeedsReauthentication('/api/settings/logo', 'GET'), false);

  const [settings, logoRoute, store, registry, file] = await Promise.all(
    [
      'app/api/settings/route.ts',
      'app/api/settings/logo/route.ts',
      'lib/brand-logo-store.ts',
      'lib/workspace-route-registry.ts',
      'app/desk-parts/brand-logo-file.ts',
    ].map(read),
  );
  // Written inside the settings transaction, after the administrator check and the workspace lock.
  assert.match(settings, /const fresh = requireAdmin\(await lockAccess\(tx, access\)\);/);
  assert.match(settings, /brand\.logo = await saveLogo\(tx, fresh, logoUpload\)/);
  assert.match(settings, /brand\.logo = await removeLogo\(tx, fresh\.ownerId\)/);
  // The stored facts come from the file the server inspected, keyed by the workspace of the session.
  assert.match(store, /facts = inspectLogo\(base64\)/);
  assert.match(store, /return \{ hash, width: facts\.width, height: facts\.height \}/);
  assert.match(store, /\[access\.ownerId, base64, facts\.bytes/);
  // Served only as the PNG it is, to members of that workspace, and never interpreted as a page.
  assert.match(
    logoRoute,
    /const access = await requireAccess\(request\);\s*const logo = await readLogo\(access\.ownerId\);/,
  );
  assert.match(logoRoute, /'Content-Type': 'image\/png'/);
  assert.match(logoRoute, /'X-Content-Type-Options': 'nosniff'/);
  assert.match(logoRoute, /'Content-Security-Policy': "default-src 'none'; sandbox"/);
  assert.match(registry, /pattern: new RegExp\('\^settings\/logo\$'\), names: \[\], handlers: rSettingsLogo/);
  // The file never leaves the browser as it is: it is redrawn on a canvas and checked like the server will.
  assert.match(file, /canvas\.toDataURL\('image\/png'\)/);
  assert.match(file, /inspectLogo\(base64\);/);
});
