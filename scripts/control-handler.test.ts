import assert from 'node:assert/strict';
import test from 'node:test';
import { CONTROL_MAX_BODY_BYTES, controlEnvironment, controlGate } from '../lib/control-handler';
import { controlRequestHeaders } from '../lib/control-signature';
import { countAccounts, planResend, resendEligibility, type ControlAccount } from '../lib/control-accounts-model';

const KEY = 'clave-de-prueba-del-centro-de-control-0123456789';
const NOW = 1797790000000;
const environment = { key: KEY, memberId: 'member-admin' };

function signed(path: string, body = '', method = 'POST', now = NOW, nonce = 'nonce-de-prueba-0001') {
  return new Request(`https://ticket.example.test${path}`, {
    method,
    headers: controlRequestHeaders(KEY, { method, pathWithQuery: path, body }, now, nonce),
    body: method === 'GET' ? undefined : body,
  });
}

function memoryNonces() {
  const seen = new Set<string>();
  return async (nonce: string) => (seen.has(nonce) ? false : (seen.add(nonce), true));
}

test('control: sin clave configurada todo responde 404', async () => {
  const result = await controlGate(signed('/api/control/ping', '', 'GET'), {
    environment: null,
    consumeNonce: memoryNonces(),
    now: () => NOW,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.response.status, 404);
  assert.equal(controlEnvironment({ DAYBOOK_CONTROL_KEY: 'corta', DAYBOOK_CONTROL_MEMBER_ID: 'x' } as never), null);
  assert.equal(controlEnvironment({ DAYBOOK_CONTROL_KEY: KEY } as never), null);
  assert.deepEqual(controlEnvironment({ DAYBOOK_CONTROL_KEY: KEY, DAYBOOK_CONTROL_MEMBER_ID: 'm1' } as never), {
    key: KEY,
    memberId: 'm1',
  });
});

test('control: acepta una llamada firmada y rechaza repetirla', async () => {
  const consumeNonce = memoryNonces();
  const first = await controlGate(signed('/api/control/accounts/resend', '{"preview":true}'), {
    environment,
    consumeNonce,
    now: () => NOW,
  });
  assert.equal(first.ok, true);
  if (first.ok) assert.deepEqual(first.json(), { preview: true });
  const again = await controlGate(signed('/api/control/accounts/resend', '{"preview":true}'), {
    environment,
    consumeNonce,
    now: () => NOW,
  });
  assert.equal(again.ok, false);
  if (!again.ok) assert.equal(again.response.status, 401);
});

test('control: firma ajena, ruta cambiada, reloj corrido o cuerpo enorme se rechazan', async () => {
  const deps = { environment, consumeNonce: memoryNonces(), now: () => NOW };
  const tampered = signed('/api/control/accounts/resend', '{"preview":true}', 'POST', NOW, 'nonce-de-prueba-0002');
  const other = new Request('https://ticket.example.test/api/control/accounts/email', {
    method: 'POST',
    headers: tampered.headers,
    body: '{"preview":true}',
  });
  for (const request of [
    other,
    signed('/api/control/ping', '', 'GET', NOW - 6 * 60 * 1000, 'nonce-de-prueba-0003'),
    new Request('https://ticket.example.test/api/control/ping'),
  ]) {
    const result = await controlGate(request, deps);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.response.status, 401);
  }
  const big = 'x'.repeat(CONTROL_MAX_BODY_BYTES + 1);
  const result = await controlGate(
    signed('/api/control/accounts/resend', big, 'POST', NOW, 'nonce-de-prueba-0004'),
    deps,
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.response.status, 413);
});

const account = (over: Partial<ControlAccount>): ControlAccount => ({
  id: 'm',
  name: 'Persona',
  email: 'persona@example.test',
  role: 'client',
  companyName: null,
  isTest: false,
  state: 'invited',
  expiresAt: null,
  remindersSent: 0,
  lastEmailAt: null,
  bouncedAt: null,
  ...over,
});

test('reenviar: solo pendientes reales con correo que no rebotó', () => {
  const accounts = [
    account({ id: 'a', state: 'invited' }),
    account({ id: 'b', state: 'expired' }),
    account({ id: 'c', state: 'bounced' }),
    account({ id: 'd', state: 'invited', isTest: true }),
    account({ id: 'e', state: 'active' }),
    account({ id: 'f', state: 'revoked' }),
    account({ id: 'g', state: 'invited', email: 'sin-arroba' }),
    account({ id: 'h', state: 'invited', role: 'owner' }),
  ];
  const all = planResend(accounts, null);
  assert.deepEqual(
    all.recipients.map(r => r.id),
    ['a', 'b'],
  );
  assert.deepEqual(
    all.excluded.map(e => [e.id, e.reason]),
    [
      ['c', 'bounced'],
      ['d', 'test'],
      ['g', 'invalid_email'],
      ['h', 'owner'],
    ],
  );
  const chosen = planResend(accounts, ['b', 'e', 'zz']);
  assert.deepEqual(
    chosen.recipients.map(r => r.id),
    ['b'],
  );
  assert.deepEqual(
    chosen.excluded.map(e => [e.id, e.reason]),
    [['e', 'active']],
  );
  assert.deepEqual(resendEligibility(account({ state: 'expired' })), { eligible: true });
  assert.deepEqual(resendEligibility(account({ role: 'admin' }), 'admin'), { eligible: false, reason: 'admin' });
  assert.deepEqual(resendEligibility(account({ role: 'admin' }), 'owner'), { eligible: true });
  const counts = countAccounts(accounts);
  assert.equal(counts.total, 7);
  assert.equal(counts.test, 1);
  assert.equal(counts.invited, 3);
});
