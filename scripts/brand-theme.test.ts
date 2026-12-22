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
  CORPORATE_NEUTRAL,
  normalizeBrand,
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
  assert.deepEqual(DEFAULT_SETTINGS.brand, {
    color: null,
    style: 'daybook',
    bar: 'neutral',
    credit: false,
    logo: null,
    showName: true,
    login: false,
  });
  for (const businessWorkspace of [false, true])
    assert.ok(availableSettingsSections({ organization: false, backups: false, businessWorkspace }).includes('brand'));
  const desk = await read('app/desk.tsx');
  // The staff desk and the client portal are both painted.
  assert.equal(desk.match(/<BrandStyle \{\.\.\.brand\} \/>/g)?.length, 2);
  assert.match(desk, /const brand = normalizeBrand\(data\.settings\.brand\)/);
});

// ---- Entrega 2: the corporate look ----

/** `--name:value` of the first block of a sheet (light) or of its `[data-theme=dark]` block. */
function tokens(css: string, theme: 'light' | 'dark'): Record<string, string> {
  const block = theme === 'light' ? /^:root\{([^}]*)\}/ : /:root:root\[data-theme=dark\]\{([^}]*)\}/;
  // Split on the `;` that ends a declaration, not on the ones inside a font list (there are none) or a var().
  return Object.fromEntries(
    (css.match(block)?.[1] ?? '')
      .split(';')
      .map(declaration => declaration.split(/:([^]*)/).slice(0, 2) as [string, string]),
  );
}

test('a stored brand is completed on read: old rows only have the colour, unknown values fall back to Daybook', () => {
  assert.deepEqual(normalizeBrand(undefined), {
    color: null,
    style: 'daybook',
    bar: 'neutral',
    credit: false,
    logo: null,
    showName: true,
    login: false,
  });
  assert.deepEqual(normalizeBrand({ color: '#1D4ED8' }), {
    color: '#1d4ed8',
    style: 'daybook',
    bar: 'neutral',
    credit: false,
    logo: null,
    showName: true,
    login: false,
  });
  assert.deepEqual(normalizeBrand({ color: 'red', style: 'corporate', bar: 'brand', credit: true }), {
    color: null,
    style: 'corporate',
    bar: 'brand',
    credit: true,
    logo: null,
    showName: true,
    login: false,
  });
  assert.deepEqual(normalizeBrand({ style: '}body{', bar: 7, credit: 'yes' }), normalizeBrand(null));
});

test('the family look keeps its sheet; the corporate look adds a light menu, straight shapes and the company bar', () => {
  // Nothing changes for a workspace that did not choose it.
  assert.equal(brandStyleSheet('#1d4ed8', { style: 'daybook', bar: 'brand' }), brandStyleSheet('#1d4ed8'));
  assert.equal(brandStyleSheet(null, { style: 'daybook' }), '');

  const css = brandStyleSheet('#1d4ed8', { style: 'corporate', bar: 'neutral' });
  // Still nothing typed by a person: selectors, hex values, token references and the fixed font list.
  assert.match(css, /^[a-zA-Z0-9#:;,\-=(){}[\]@ "]+$/);
  assert.doesNotMatch(css, /url|expression|import|</i);
  for (const theme of ['light', 'dark'] as const) {
    const t = tokens(css, theme);
    // The menu takes the page's own surfaces and its marker the theme's brand tone, in every theme block
    // (the package redefines the rail in each of them).
    assert.equal(t['--db-rail-bg'], 'var(--db-surface)', theme);
    assert.equal(t['--db-rail-text'], 'var(--db-text)', theme);
    assert.equal(t['--db-rail-indicator'], 'var(--db-brand)', theme);
    assert.equal(t['--brand-on-rail'], 'var(--db-brand)', theme);
    assert.equal(t['--db-radius-control'], '4px', theme);
    assert.equal(t['--db-radius-card'], '6px', theme);
    assert.match(t['--db-font-sans'], /^var\(--font-corporate,system-ui\),system-ui,/, theme);
    assert.equal(t['--company-bar-bg'], 'var(--db-surface)', theme);
  }
  assert.equal(tokens(css, 'light')['--db-action'], '#1d4ed8');
  // The system-dark block says the same as the chosen-dark one.
  const dark = css.match(/:root:root\[data-theme=dark\]\{([^}]*)\}/)?.[1];
  assert.ok(dark && css.endsWith(`:root:root:not([data-theme=light]){${dark}}}`));

  // Without a colour of its own a corporate workspace is neutral, not gold.
  const neutral = brandStyleSheet(null, { style: 'corporate' });
  assert.equal(tokens(neutral, 'light')['--db-action'], CORPORATE_NEUTRAL);
  assert.doesNotMatch(neutral, /#805a0e|#efc56e|#edc879/);
});

test('whatever the colour, the corporate button, the company bar and its mark read in both themes', () => {
  let checked = 0;
  for (let hue = 0; hue < 360; hue += 12)
    for (const saturation of [0, 0.35, 0.7, 1])
      for (const lightness of [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95]) {
        const color = hsl(hue, saturation, lightness);
        for (const bar of ['neutral', 'brand'] as const) {
          const css = brandStyleSheet(color, { style: 'corporate', bar });
          for (const theme of ['light', 'dark'] as const) {
            const t = tokens(css, theme),
              where = `${color} ${bar} ${theme}`;
            assert.ok(contrast(t['--db-action'], t['--db-action-text']) >= 4.5, `button ${where}`);
            assert.ok(contrast(t['--db-action-hover'], t['--db-action-text']) >= 4.5, `button hover ${where}`);
            assert.ok(contrast(t['--company-mark-bg'], t['--company-mark-text']) >= 4.5, `mark ${where}`);
            if (bar === 'brand') {
              assert.ok(contrast(t['--company-bar-bg'], t['--company-bar-text']) >= 4.5, `bar ${where}`);
              // The mark stands out from the bar it sits on.
              assert.ok(contrast(t['--company-mark-bg'], t['--company-bar-bg']) >= 3, `mark on bar ${where}`);
            }
            checked += 1;
          }
        }
      }
  assert.ok(checked > 2000);
});

test('the corporate rules only reach a desk or a portal that chose the look, and Daybook leaves the menu there', async () => {
  const css = (await read('app/brand-corporate.css')).replace(/\/\*[^]*?\*\//g, '');
  // Every rule hangs from the attribute or styles the company's own parts (which only that look renders); the bar
  // may also answer to Bita docked beside it.
  for (const [, selectors] of css.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g))
    // Commas inside :is(…) do not separate selectors.
    for (const selector of selectors.split(/,(?![^(]*\))/))
      assert.match(
        selector.trim(),
        /^\[data-brand-style='corporate'\]|^(?::root:root )?\.(?:app|client)-shell\[data-brand-style='corporate'\]|^(?:html\[data-bita-docked\] )?\.company-/,
        selector,
      );
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'colours come from tokens, never by hand');

  const [desk, sidebar, portal, panel, server, route] = await Promise.all(
    [
      'app/desk.tsx',
      'app/desk-parts/sidebar.tsx',
      'app/client-portal.tsx',
      'app/desk-parts/brand-panel.tsx',
      'lib/server.ts',
      'app/api/settings/route.ts',
    ].map(read),
  );
  assert.match(desk, /<div className="app-shell" data-brand-style=\{corporate \? 'corporate' : undefined\}>/);
  assert.match(portal, /<div className="client-shell" data-brand-style=\{corporate \? 'corporate' : undefined\}>/);
  // Daybook's logo and the workspace box are not in the corporate menu; «Cambiar de espacio» moves to the bar.
  assert.match(sidebar, /\{!corporate && \(\s*<>\s*<div className="db-brand-block db-on-dark">/);
  assert.match(await read('app/company-bar.tsx'), /<Link href=\{workspacesHref\} className="company-switch">/);
  // «Con tecnología de Daybook Ticket» only when the workspace asked for it.
  assert.match(desk, /\{corporate && brand\.credit && <span>\{DAYBOOK_CREDIT\}<\/span>\}/);
  assert.match(portal, /\{corporate && brand\.credit && <span>\{DAYBOOK_CREDIT\}<\/span>\}/);
  // The form saves the whole brand; the server takes closed lists and merges with what was stored.
  assert.match(panel, /brand: \{\s*color,\s*style,\s*bar,\s*credit,\s*showName,/);
  assert.match(server, /style: z\.enum\(\['daybook', 'corporate'\]\)\.optional\(\)/);
  assert.match(server, /bar: z\.enum\(\['neutral', 'brand'\]\)\.optional\(\)/);
  assert.match(route, /brand = normalizeBrand\(\{ \.\.\.previous\.brand, \.\.\.patch \}\)/);
});
