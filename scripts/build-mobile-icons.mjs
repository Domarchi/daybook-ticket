// Draws the mobile app's icons from the family symbol in @daybook/design, so they never drift from the brand.
// Run from the repository root after the symbol changes: `node scripts/build-mobile-icons.mjs`.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}mobile/assets/images/`;
const INK = '#11120F';
const markOnDark = await readFile(`${root}node_modules/@daybook/design/src/marca/daybook-mark-on-dark.svg`);

/** The symbol at `size` px, transparent around it. */
const mark = size => sharp(markOnDark, { density: 600 }).resize(size, size).png().toBuffer();

/** A square of `size` px with the symbol centred at `ratio` of its width. */
async function plate(size, ratio, background) {
  return sharp({ create: { width: size, height: size, channels: 4, background } })
    .composite([{ input: await mark(Math.round(size * ratio)), gravity: 'centre' }])
    .png();
}

const clear = { r: 0, g: 0, b: 0, alpha: 0 };
await (await plate(1024, 0.72, INK)).toFile(`${out}icon.png`);
// Android masks the adaptive icon to its shape: the symbol stays inside the central safe zone (66 %).
await (await plate(512, 0.56, clear)).toFile(`${out}android-icon-foreground.png`);
await sharp({ create: { width: 512, height: 512, channels: 4, background: INK } })
  .png()
  .toFile(`${out}android-icon-background.png`);
await (await plate(228, 1, clear)).toFile(`${out}splash-icon.png`);
await (await plate(48, 0.92, INK)).toFile(`${out}favicon.png`);

// Themed (monochrome) icon: Android tints it, so only the outline of the symbol matters.
const silhouette = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><path fill="#fff" fill-rule="evenodd" d="M20 18H47C66.8 18 81 30.1 81 48C81 65.9 66.8 78 47 78H20V18ZM20 27V35.4H42C47.2 35.4 50.2 37.9 52.5 41.5L56.1 47.3C56.8 48.4 56.8 49.6 56.1 50.7L52.5 56.5C50.2 60.1 47.2 62.6 42 62.6H20V72H43.5C51.5 72 57.2 68.3 60.9 62.3L63.4 58.3C66 54.2 69.7 52.1 74.7 52.1H81V46.9H74.7C69.7 46.9 66 44.8 63.4 40.7L60.9 36.7C57.2 30.7 51.5 27 43.5 27H20Z"/><path fill="#fff" d="M45.9 49L52.5 37.2L59.1 49L52.5 60.8Z"/></svg>',
);
await sharp({ create: { width: 432, height: 432, channels: 4, background: clear } })
  .composite([
    { input: await sharp(silhouette, { density: 600 }).resize(242, 242).png().toBuffer(), gravity: 'centre' },
  ])
  .png()
  .toFile(`${out}android-icon-monochrome.png`);

console.log('Íconos de la app móvil generados en mobile/assets/images/.');
