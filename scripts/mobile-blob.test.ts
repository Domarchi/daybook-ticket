import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { MAX_ATTACHMENT_BYTES } from '../lib/attachments-validation';
import { BLOB_API_URL, BLOB_API_VERSION } from '../mobile/src/attachments/blob';
import { MAX_PHOTO_BYTES, MAX_PHOTOS } from '../mobile/src/attachments/upload';

/**
 * The mobile app sends photo bytes to the private store with its own small request instead of `@vercel/blob/client`
 * (which brings Node-only code). These tests fail when the web's package changes the protocol it speaks, so both
 * clients keep uploading the same way.
 */
function blobSource() {
  const root = dirname(createRequire(import.meta.url).resolve('@vercel/blob'));
  return readdirSync(root)
    .filter(name => name.endsWith('.js'))
    .map(name => readFileSync(join(root, name), 'utf8'))
    .join('\n');
}

test('the app speaks the same store API version and address as the web', () => {
  const source = blobSource();
  const version = /var BLOB_API_VERSION = (\d+);/.exec(source)?.[1];
  assert.equal(String(BLOB_API_VERSION), version);
  assert.ok(source.includes(`"${BLOB_API_URL}"`));
});

test('the headers the app sends are the ones the web package sends', () => {
  const source = blobSource();
  for (const header of [
    'x-vercel-blob-access',
    'x-content-type',
    'x-vercel-blob-store-id',
    'x-api-version',
    'x-content-length',
    'x-api-blob-request-id',
    'x-api-blob-request-attempt',
  ])
    assert.ok(source.includes(`"${header}"`), header);
  assert.ok(source.includes('vercel_blob_client_'));
});

test('photo limits match the server', () => {
  assert.equal(MAX_PHOTO_BYTES, MAX_ATTACHMENT_BYTES);
  assert.equal(MAX_PHOTOS, 5);
});
