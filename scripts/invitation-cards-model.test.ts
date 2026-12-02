import assert from 'node:assert/strict';
import test from 'node:test';
import { encode } from 'uqr';
import { cardExpiry, cardSite, qrPath } from '../lib/invitation-cards-model';

const link = `https://daybook.example.test/login?invite=${'ab'.repeat(32)}`;

/** Paints the path back onto a grid, so the test compares modules, not strings. */
function paint(size: number, path: string): boolean[][] {
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g))
    for (let i = 0; i < Number(width); i++) grid[Number(y)][Number(x) + i] = true;
  return grid;
}

test('the printed path has exactly the dark modules of the QR code, with error correction M', () => {
  const { size, path } = qrPath(link);
  const qr = encode(link, { ecc: 'M', border: 4 });
  assert.equal(size, qr.size);
  assert.deepEqual(paint(size, path), qr.data);
});

test('the quiet zone of 4 modules stays white on every side', () => {
  const { size, path } = qrPath(link);
  const grid = paint(size, path);
  for (let i = 0; i < 4; i++) {
    assert.ok(grid[i].every(dark => !dark));
    assert.ok(grid[size - 1 - i].every(dark => !dark));
    assert.ok(grid.every(row => !row[i] && !row[size - 1 - i]));
  }
});

test('the same link always prints the same code, and another link prints another one', () => {
  assert.deepEqual(qrPath(link), qrPath(link));
  assert.notEqual(qrPath(link).path, qrPath(link.replace('ab', 'cd')).path);
});

test('the card names the host of the link and a date in Chile, and stays quiet when it cannot', () => {
  assert.equal(cardSite(link), 'daybook.example.test');
  assert.equal(cardSite('no es un enlace'), '');
  assert.match(cardExpiry('2026-12-05T21:30:00.000Z'), /5 de diciembre de 2026.*18:30/);
  assert.equal(cardExpiry(undefined), '');
  assert.equal(cardExpiry('mañana'), '');
});
