// Genera la guía impresa de Daybook (docs/impresos/guia-usuario.html) como PDF A4 de dos caras.
// Uso: node scripts/print-guide.mjs [--site=https://soporte.tuempresa.cl] [--out=outputs/impresos/guia-daybook.pdf]
// El QR de la guía solo abre la página de inicio de sesión: no crea cuentas. Las cuentas se activan con la tarjeta
// personal («Imprimir tarjetas con QR» en Accesos). Cuando cambie el dominio (docs/DOMINIO_PROPIO.md), vuelve a
// generarla con --site.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { renderSVG } from 'uqr';

const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const site = new URL(arg('site') || 'https://daybook-ticket.vercel.app');
if (site.protocol !== 'https:' || site.pathname !== '/' || site.search || site.hash)
  throw new Error('--site debe ser solo el origen https, por ejemplo https://soporte.tuempresa.cl');
const root = resolve(import.meta.dirname, '..');
const out = resolve(root, arg('out') || 'outputs/impresos/guia-daybook.pdf');

const qr = renderSVG(site.origin, { ecc: 'M', border: 1, pixelSize: 1, whiteColor: '#fff', blackColor: '#11120f' });
// El símbolo de Daybook sobre fondo oscuro, del mismo paquete de marca que usa la app.
const mark = readFileSync(resolve(root, 'node_modules/@daybook/design/src/marca/daybook-mark-on-dark.svg'), 'utf8');
const html = readFileSync(resolve(root, 'docs/impresos/guia-usuario.html'), 'utf8')
  .replace('{{QR}}', qr)
  .replaceAll('{{SITE}}', site.host)
  .replaceAll('{{MARK}}', mark);

// El Chrome instalado en el equipo, como las pruebas de navegador (playwright.config.ts).
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  // La fuente Geist de la app viene de Google Fonts; sin red, la guía sale con Noto Sans.
  await page.setContent(html, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  // Cada cara mide una hoja exacta y corta lo que sobra: si un texto no cabe, avisa en vez de perderlo en silencio.
  const overflowing = await page.$$eval('.content', sections =>
    sections.flatMap((section, index) => (section.scrollHeight > section.clientHeight + 1 ? [index + 1] : [])),
  );
  if (overflowing.length) throw new Error(`No cabe el texto en la cara ${overflowing.join(' y ')}: acórtalo.`);
  mkdirSync(dirname(out), { recursive: true });
  await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true });
  console.log(`Guía generada: ${out} (QR a ${site.origin})`);
} finally {
  await browser.close();
}
