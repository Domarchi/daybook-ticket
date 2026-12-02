import { encode } from 'uqr';

/** The data printed on one card: the same fields as the links CSV (Fase 7). */
export type PrintableInvitation = {
  name: string;
  email: string;
  company: string;
  assetTag: string;
  url: string;
};

/**
 * The QR code of a link as one SVG path in module units. Error correction M survives a crease or a smudge on paper;
 * the quiet zone of 4 modules is the one the standard asks for, so phone cameras read it next to printed text.
 */
export function qrPath(text: string): { size: number; path: string } {
  const qr = encode(text, { ecc: 'M', border: 4 });
  let path = '';
  qr.data.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      if (!row[x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < row.length && row[end]) end++;
      path += `M${x} ${y}h${end - x}v1h${x - end}z`;
      x = end;
    }
  });
  return { size: qr.size, path };
}

/** Where people sign in after activating: the host of their own link, so the card never names another address. */
export function cardSite(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** «2 de diciembre de 2026, 18:30», in Chile's time like the links CSV; empty when the date is unknown. */
export function cardExpiry(expiresAt: string | undefined): string {
  const date = expiresAt ? new Date(expiresAt) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('es-CL', {
    timeZone: 'America/Santiago',
    dateStyle: 'long',
    timeStyle: 'short',
    hourCycle: 'h23',
  });
}
