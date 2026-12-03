import assert from 'node:assert/strict';
import test from 'node:test';
import { createLogger } from 'better-auth';
import { authLogCategory, safeAuthLogger } from '../lib/auth-logging';

const lines = (calls: { arguments: unknown[] }[]) =>
  calls.map(call => {
    assert.equal(call.arguments.length, 1, 'One JSON line per event, nothing appended.');
    const { at, ...rest } = JSON.parse(String(call.arguments[0]));
    assert.ok(Number.isFinite(Date.parse(at)));
    return rest;
  });

test('Better Auth errors and warnings keep a category and a safe code, never SQL, tokens or emails', t => {
  const errors = t.mock.method(console, 'error', () => undefined);
  const warnings = t.mock.method(console, 'warn', () => undefined);
  const other = t.mock.method(console, 'log', () => undefined);
  const fakeSecret = 'QA_ONLY_SESSION_TOKEN_SENTINEL';
  const email = 'persona.ficticia@example.test';
  const query = 'SELECT * FROM "authSession" WHERE token=$1';
  const failure = Object.assign(new Error(`Failed query: ${query}; params: ${fakeSecret} ${email}`), {
    code: '57P01',
    query,
    params: [fakeSecret, email],
    cause: new Error(`connection timeout ${fakeSecret}`),
  });
  const logger = createLogger(safeAuthLogger);
  logger.error(`Better auth was unable to query your database.\nError: ${fakeSecret}`, failure, { token: fakeSecret });
  logger.warn(`Invalid password for ${email}`, { code: email });
  logger.warn(`Rate limiting could not determine a client IP ${fakeSecret}`);
  logger.error(`Something new ${email}`, { code: 'lowercase-token-value' });
  logger.info(fakeSecret, failure);
  logger.debug(fakeSecret, failure);
  logger.success(fakeSecret, failure);

  assert.equal(logger.level, 'warn');
  assert.deepEqual(lines(errors.mock.calls), [
    { level: 'error', event: 'auth_error', category: 'database', code: '57P01' },
    { level: 'error', event: 'auth_error', category: 'other' },
  ]);
  assert.deepEqual(lines(warnings.mock.calls), [
    { level: 'warn', event: 'auth_warning', category: 'credentials' },
    { level: 'warn', event: 'auth_warning', category: 'rate_limit' },
  ]);
  assert.equal(other.mock.calls.length, 0, 'The existing warning threshold remains in effect.');
  const output = JSON.stringify([...errors.mock.calls, ...warnings.mock.calls].map(call => call.arguments));
  for (const privateValue of [
    fakeSecret,
    email,
    query,
    'params',
    'connection timeout',
    'unable to query',
    'Invalid password',
    'lowercase-token-value',
    'stack',
  ])
    assert.ok(!output.includes(privateValue), privateValue);
});

test('the categories come from a closed list matched against the message', () => {
  assert.equal(authLogCategory('Failed to create session'), 'database');
  assert.equal(authLogCategory('[better-auth] Base URL is not set.'), 'configuration');
  assert.equal(authLogCategory('Password is too short'), 'password_policy');
  assert.equal(authLogCategory('Reset Password: User not found'), 'credentials');
  assert.equal(authLogCategory('Verification email isn’t enabled'), 'verification');
  assert.equal(authLogCategory('OAuth callback missing authorization code'), 'oauth');
  assert.equal(authLogCategory({ message: 'not a string' }), 'other');
});

test('the safe callback never runs provider getters or serializes error properties', t => {
  const errors = t.mock.method(console, 'error', () => undefined);
  let inspected = false;
  const payload = Object.defineProperties(
    {},
    Object.fromEntries(
      ['code', 'message', 'stack', 'cause', 'query', 'params', 'toJSON'].map(name => [
        name,
        {
          get() {
            inspected = true;
            throw new Error('Provider payload must remain unread.');
          },
        },
      ]),
    ),
  );
  const hostile = new Proxy(
    {},
    {
      getOwnPropertyDescriptor() {
        throw new Error('A proxy that throws only costs the detail.');
      },
    },
  );
  assert.doesNotThrow(() => safeAuthLogger.log!('error', 'Untrusted external message', payload));
  assert.doesNotThrow(() => safeAuthLogger.log!('error', 'Failed to create session', hostile));
  assert.equal(inspected, false);
  assert.deepEqual(lines(errors.mock.calls), [
    { level: 'error', event: 'auth_error', category: 'other' },
    { level: 'error', event: 'auth_error', category: 'database' },
  ]);
});
