import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONTROL_HEADERS,
  canonicalControlRequest,
  controlRequestHeaders,
  signControlRequest,
  verifyControlRequest,
} from '../lib/control-signature';

const KEY = 'test-key-for-daybook-control-0123456789abcdef';
const NOW = 1797790000000;
const INPUT = {
  timestamp: String(NOW),
  nonce: 'nonce0123456789abcdef',
  method: 'post',
  pathWithQuery: '/api/control/accounts/resend',
  body: '{"preview":true}',
};

// The same vector is asserted in each app's copy of this file: if it changes here it must change there too.
test('firma: vector compartido con las apps', () => {
  assert.equal(
    canonicalControlRequest(INPUT),
    'daybook-control-v1\n1797790000000\nnonce0123456789abcdef\nPOST\n/api/control/accounts/resend\n' +
      'd54fec48620d3b4efc898f97e9b6677b880973d4803ceec42b29ef14c66c4917',
  );
  assert.equal(signControlRequest(KEY, INPUT), 'd4b098d09aac892b7f62ed75592222f2ea6e35f957ea92a589c6ea7c569e008e');
});

test('firma: verificación acepta una llamada correcta y rechaza cambios', () => {
  const headers = controlRequestHeaders(
    KEY,
    { method: 'GET', pathWithQuery: '/api/control/ping', body: '' },
    NOW,
    'abcdefghijklmnop',
  );
  const base = {
    timestamp: headers[CONTROL_HEADERS.timestamp],
    nonce: headers[CONTROL_HEADERS.nonce],
    signature: headers[CONTROL_HEADERS.signature],
    method: 'GET',
    pathWithQuery: '/api/control/ping',
    body: '',
  };
  assert.deepEqual(verifyControlRequest(KEY, base, NOW), { ok: true, nonce: 'abcdefghijklmnop', timestamp: NOW });
  assert.deepEqual(verifyControlRequest(KEY, { ...base, pathWithQuery: '/api/control/accounts' }, NOW), {
    ok: false,
    reason: 'bad_signature',
  });
  assert.deepEqual(verifyControlRequest(KEY, { ...base, body: '{}' }, NOW), { ok: false, reason: 'bad_signature' });
  assert.deepEqual(verifyControlRequest('otra-clave-distinta-de-la-original-123456', base, NOW), {
    ok: false,
    reason: 'bad_signature',
  });
  assert.deepEqual(verifyControlRequest(KEY, base, NOW + 5 * 60 * 1000 + 1), { ok: false, reason: 'stale' });
  assert.deepEqual(verifyControlRequest(KEY, { ...base, signature: null }, NOW), { ok: false, reason: 'missing' });
  assert.deepEqual(verifyControlRequest(KEY, { ...base, nonce: 'corto' }, NOW), { ok: false, reason: 'malformed' });
});
