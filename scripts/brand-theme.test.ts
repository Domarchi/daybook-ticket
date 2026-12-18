// Marca por empresa (entrega 1): the workspace's own colour. Any colour a person picks must end up readable
// in both themes, reach CSS only as six hex digits, and be changed only by an administrator.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  BRAND_SURFACES,
  brandColorNote,
  brandPalette,
  brandStyleSheet,
  contrast,
  parseBrandColor,
  toHex,
} from '../lib/brand-theme';
import { availableSettingsSections } from '../lib/settings-sections';
import { DEFAULT_SETTINGS } from '../lib/types';

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

/** hue 0–360, saturation and lightness 0–1 → #rrggbb. */
function hsl(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12,
    a = s * Math.min(l, 1 - l),
    f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

test('a colour is six hex digits, with or without #, in any case; anything else is no colour', () => {
  assert.equal(parseBrandColor('#1D4ED8'), '#1d4ed8');
  assert.equal(parseBrandColor(' 1d4ed8 '), '#1d4ed8');
  for (const bad of ['', '#fff', '#12345g', 'red', '#1d4ed8;color:red', 'url(x)', null, undefined, 123])
    assert.equal(parseBrandColor(bad), null, String(bad));
  assert.equal(brandPalette('nope'), null);
});

test('whatever colour is picked, every derived tone reads on its surfaces (WCAG AA) in both themes', () => {
  const picked: string[] = ['#000000', '#ffffff', '#805a0e', '#f2c400', '#1d4ed8', '#ff0000', '#00ff00', '#808080'];
  for (let hue = 0; hue < 360; hue += 10)
    for (const saturation of [0.15, 0.5, 1])
      for (const lightness of [0.06, 0.2, 0.35, 0.5, 0.65, 0.8, 0.94]) picked.push(hsl(hue, saturation, lightness));
  const { light, dark, rail } = BRAND_SURFACES;
  for (const color of picked) {
    const palette = brandPalette(color)!;
    assert.ok(palette, color);
    for (const surface of [light.surface, light.bg, light.muted, palette.light.soft])
      assert.ok(contrast(palette.light.brand, surface) >= 4.5, `${color}: light ${palette.light.brand} on ${surface}`);
    for (const surface of [dark.surface, dark.bg, dark.raised, dark.muted, palette.dark.soft])
      assert.ok(contrast(palette.dark.brand, surface) >= 4.5, `${color}: dark ${palette.dark.brand} on ${surface}`);
    for (const surface of [rail.light, rail.dark])
      assert.ok(contrast(palette.light.rail, surface) >= 4.5, `${color}: rail ${palette.light.rail} on ${surface}`);
    assert.ok(contrast(palette.dark.rail, rail.dark) >= 4.5, `${color}: dark rail`);
    assert.ok(contrast(palette.light.focus, light.bg) >= 3 && contrast(palette.dark.focus, dark.bg) >= 3, color);
    assert.ok(contrast(palette.onColor, color) >= 4.5, `${color}: text ${palette.onColor} on the colour itself`);
  }
});

test('a colour that already reads is kept as picked; one that does not is only moved as far as needed', () => {
  assert.equal(brandPalette('#1d4ed8')!.light.brand, '#1d4ed8');
  const yellow = brandPalette('#f2c400')!;
  assert.notEqual(yellow.light.brand, '#f2c400');
  assert.equal(yellow.onColor, '#000000');
  assert.match(brandColorNote('#f2c400'), /texto va en oscuro/);
  assert.match(brandColorNote('#1d4ed8'), /texto va en blanco y se lee bien/);
});

test('the surfaces the tones are checked against are the ones @daybook/design ships', async () => {
  const css = await readFile(new URL('../node_modules/@daybook/design/dist/tokens.css', import.meta.url), 'utf8');
  const lightBlock = css.slice(css.indexOf(':root {', css.indexOf('--db-bg') - 400)),
    darkBlock = css.slice(css.indexOf(':root[data-theme="dark"]'));
  const value = (block: string, name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`).exec(block)?.[1];
  assert.equal(value(lightBlock, '--db-bg'), BRAND_SURFACES.light.bg);
  assert.equal(value(lightBlock, '--db-surface'), BRAND_SURFACES.light.surface);
  assert.equal(value(lightBlock, '--db-surface-muted'), BRAND_SURFACES.light.muted);
  assert.equal(value(lightBlock, '--db-rail-bg'), BRAND_SURFACES.rail.light);
  assert.equal(value(darkBlock, '--db-bg'), BRAND_SURFACES.dark.bg);
  assert.equal(value(darkBlock, '--db-surface'), BRAND_SURFACES.dark.surface);
  assert.equal(value(darkBlock, '--db-surface-raised'), BRAND_SURFACES.dark.raised);
  assert.equal(value(darkBlock, '--db-surface-muted'), BRAND_SURFACES.dark.muted);
  assert.equal(value(darkBlock, '--db-rail-bg'), BRAND_SURFACES.rail.dark);
});

test('the style sheet is empty without a colour and otherwise holds nothing but selectors and hex values', () => {
  assert.equal(brandStyleSheet(null), '');
  assert.equal(brandStyleSheet(undefined), '');
  assert.equal(brandStyleSheet('#1d4ed8;}body{display:none'), '');
  const css = brandStyleSheet('#1D4ED8');
  // Selectors, the six-digit values and punctuation: no quotes, no url(), no angle brackets, nothing typed.
  assert.match(css, /^[a-z0-9#:;,\-=(){}[\]@ ]+$/);
  assert.doesNotMatch(css, /url|expression|import|</i);
  assert.match(css, /^:root\{--db-brand:#1d4ed8;/);
  // As heavy as the package's system-dark rule (three simple selectors), so coming later is enough to win.
  assert.match(css, /:root:root\[data-theme=dark\]\{--db-brand:#[0-9a-f]{6};/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)\{:root:root:not\(\[data-theme=light\]\)\{/);
  for (const name of [
    '--db-brand-soft',
    '--db-focus',
    '--db-rail-indicator',
    '--db-rail-focus',
    '--brand-on-light',
    '--brand-soft-on-light',
    '--brand-focus-on-light',
    '--brand-on-rail',
    '--brand-on-dark',
    '--brand-soft-on-dark',
  ])
    assert.match(css, new RegExp(`${name}:#[0-9a-f]{6}`), name);
});

test('the fixed-theme brand tones default to Daybook’s and no style sheet names the gold by hand any more', async () => {
  const tokens = await read('app/tokens.css');
  for (const [name, hex] of [
    ['--brand-on-light', '#805a0e'],
    ['--brand-soft-on-light', '#faf3e3'],
    ['--brand-focus-on-light', '#a46d09'],
    ['--brand-on-rail', '#efc56e'],
    ['--brand-on-dark', '#edc879'],
    ['--brand-soft-on-dark', '#292315'],
  ])
    assert.match(tokens, new RegExp(`${name}: ${hex};`), name);
  const files = (await readdir(new URL('../app', import.meta.url), { recursive: true })).filter(
    file => file.endsWith('.css') && file !== 'tokens.css',
  );
  assert.ok(files.length > 20);
  for (const file of files) {
    // A fallback inside var(--accent, #805a0e) follows the variable, so it stays.
    const css = (await read(`app/${file}`)).replace(/var\(--[a-z0-9-]+,\s*#[0-9a-fA-F]{6}\)/g, '');
    assert.doesNotMatch(css, /#(805a0e|faf3e3|a46d09|efc56e|edc879|292315)(?![0-9a-f])/i, file);
  }
});

test('only an administrator changes the brand, and the colour is validated before it is stored', async () => {
  const [route, server, section, view, exported] = await Promise.all([
    read('app/api/settings/route.ts'),
    read('lib/server.ts'),
    read('app/desk-parts/section-view.tsx'),
    read('app/desk-parts/settings-view.tsx'),
    read('lib/business-export.ts'),
  ]);
  assert.match(route, /requireAdmin\(await requireAccess\(request\)\)/);
  assert.match(route, /requireAdmin\(await lockAccess\(/);
  assert.match(server, /brand: brandSettingsSchema,/);
  assert.match(server, /regex\(\/\^#\[0-9a-fA-F\]\{6\}\$\//);
  // Marca lives inside Ajustes del espacio, which only administrators reach.
  assert.match(section, /view === 'settings' && isAdmin/);
  assert.match(view, /section === 'brand' && \(\s*<BrandPanel/);
  assert.match(exported, /'brand',data::jsonb->'brand'/);
});

test('Marca is a section of every workspace and a workspace starts without a colour of its own', async () => {
  assert.deepEqual(DEFAULT_SETTINGS.brand, { color: null });
  for (const businessWorkspace of [false, true])
    assert.ok(availableSettingsSections({ organization: false, backups: false, businessWorkspace }).includes('brand'));
  const desk = await read('app/desk.tsx');
  // The staff desk and the client portal are both painted.
  assert.equal(desk.match(/<BrandStyle color=\{data\.settings\.brand\?\.color\} \/>/g)?.length, 2);
});
