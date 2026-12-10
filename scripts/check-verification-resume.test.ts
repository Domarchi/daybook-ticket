import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  INVITE_DRAFT_TTL_MS,
  clearInviteDraft,
  decodeInviteDraft,
  encodeInviteDraft,
  readInviteDraft,
  saveInviteDraft,
  verificationResumePath,
} from '../lib/verification-resume';

test('only an explicit, safe return address resumes after verifying', () => {
  assert.equal(verificationResumePath(undefined), null, 'opened by hand: stays on the page');
  assert.equal(verificationResumePath(''), null);
  assert.equal(verificationResumePath('/'), '/');
  assert.equal(verificationResumePath('/?view=team'), '/?view=team');
  assert.equal(verificationResumePath('/?ticket=12'), '/?ticket=12');
  assert.equal(verificationResumePath('/w/acme'), '/w/acme');
  for (const unsafe of ['https://outside.test/', '//outside.test', '/api/members', '/?foo=1', '/\\outside', 42])
    assert.equal(verificationResumePath(unsafe), null, String(unsafe));
});

class MemoryStorage {
  items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}

test('the invitation draft comes back after the identity check and then disappears', () => {
  const storage = new MemoryStorage(),
    now = 1_800_000_000_000;
  saveInviteDraft(
    storage,
    'k',
    {
      name: 'Persona Ficticia',
      email: 'persona@example.test',
      role: 'client',
      customerCompanyId: 'company-1',
      phone: '+56 9 1234 5678',
      assetTag: 'NB-0042',
      equipmentKind: 'computer',
      serial: 'SN-1',
      model: '',
      password: 'never-kept',
      'access-requests-mode': 'x',
    },
    now,
  );
  const draft = readInviteDraft(storage, 'k', now + 60_000);
  assert.deepEqual(draft, {
    name: 'Persona Ficticia',
    email: 'persona@example.test',
    role: 'client',
    customerCompanyId: 'company-1',
    phone: '+56 9 1234 5678',
    assetTag: 'NB-0042',
    equipmentKind: 'computer',
    serial: 'SN-1',
  });
  assert.ok(!storage.getItem('k')!.includes('never-kept'), 'only the form fields are stored');
  clearInviteDraft(storage, 'k');
  assert.equal(readInviteDraft(storage, 'k', now + 60_000), null);
});

test('an old, future or broken draft is ignored and removed', () => {
  const storage = new MemoryStorage(),
    now = 1_800_000_000_000;
  saveInviteDraft(storage, 'k', { name: 'Persona' }, now);
  assert.equal(readInviteDraft(storage, 'k', now + INVITE_DRAFT_TTL_MS + 1), null);
  assert.equal(storage.getItem('k'), null, 'an expired draft is cleaned up');
  assert.equal(decodeInviteDraft(encodeInviteDraft({ name: 'Persona' }, now + 5000), now), null);
  for (const raw of ['{', 'null', '[]', '{"savedAt":"x","draft":{}}', '{"savedAt":1,"draft":null}'])
    assert.equal(decodeInviteDraft(raw, 2), null, raw);
  assert.equal(encodeInviteDraft({ name: '   ', email: 3 }, now), null, 'an empty form stores nothing');
});

test('storage that throws never breaks the form', () => {
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.doesNotThrow(() => saveInviteDraft(broken, 'k', { name: 'Persona' }, 1));
  assert.equal(readInviteDraft(broken, 'k', 1), null);
  assert.doesNotThrow(() => clearInviteDraft(broken, 'k'));
  assert.equal(readInviteDraft(null, 'k', 1), null);
});

test('the security pages resume only from return_to and never while recovery codes are on screen', () => {
  const page = readFileSync('app/security/page.tsx', 'utf8'),
    spacePage = readFileSync('app/w/[workspaceId]/security/page.tsx', 'utf8'),
    accountPage = readFileSync('app/account/security/page.tsx', 'utf8'),
    center = readFileSync('app/security-center.tsx', 'utf8');
  assert.match(page, /resumeTo=\{verificationResumePath\(raw\)\}/);
  assert.match(spacePage, /resumeTo=\{verificationResumePath\(raw\) \? returnTo : null\}/);
  assert.doesNotMatch(accountPage, /resumeTo/, 'the account page opened by hand never redirects');
  assert.match(center, /const resume = embedded \? null : resumeTo;/);
  assert.match(center, /if \(enrolling\) setNotice\('Identidad verificada\.'\);/);
});
