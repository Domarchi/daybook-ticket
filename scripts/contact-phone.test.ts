import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  contactPhoneHref,
  contactPhoneNeedsConfirmation,
  contactPhoneProblem,
  normalizeContactPhone,
} from '../lib/contact-phone';
import { inviteMemberSchema } from '../lib/server';
import { publicMember } from '../lib/access';
import { WORKSPACE_ROUTE_REGISTRY } from '../lib/workspace-route-registry';

test('a Chilean mobile is accepted in any usual spelling and kept in one format', () => {
  for (const raw of [
    '+56 9 1234 5678',
    '+56912345678',
    '56912345678',
    '912345678',
    '9 1234 5678',
    ' (+56) 9-1234-5678 ',
    '+56 9.1234.5678',
  ])
    assert.equal(normalizeContactPhone(raw), '+56 9 1234 5678', raw);
  assert.equal(contactPhoneProblem('9 8765 4321'), null);
});

test('anything that is not a Chilean mobile is refused with a message that names the rule', () => {
  for (const raw of [
    '',
    '   ',
    '2 2345 6789',
    '+56 2 2345 6789',
    '12345678',
    '9 1234 567',
    '9 1234 56789',
    '+1 912 345 678',
    '+57 912345678',
    '9 1234 5678 ext 2',
    '+56+912345678',
    '=9 1234 5678',
    'x'.repeat(41),
  ])
    assert.equal(normalizeContactPhone(raw), null, raw);
  assert.equal(normalizeContactPhone(undefined), null);
  assert.equal(normalizeContactPhone(912345678), null);
  assert.match(contactPhoneProblem('') ?? '', /Indica el número de celular/);
  assert.match(contactPhoneProblem(undefined) ?? '', /Indica el número de celular/);
  assert.match(contactPhoneProblem('2 2345 6789') ?? '', /debe ser chileno/);
});

test('only a client who has not confirmed yet is asked, once', () => {
  assert.equal(contactPhoneNeedsConfirmation({ role: 'client', phoneConfirmedAt: null }), true);
  assert.equal(contactPhoneNeedsConfirmation({ role: 'client' }), true, 'people created before 0019');
  assert.equal(contactPhoneNeedsConfirmation({ role: 'client', phoneConfirmedAt: '2026-12-01T12:00:00.000Z' }), false);
  for (const role of ['owner', 'admin', 'agent'])
    assert.equal(contactPhoneNeedsConfirmation({ role, phoneConfirmedAt: null }), false, role);
  assert.equal(contactPhoneHref('+56 9 1234 5678'), 'tel:+56912345678');
});

test('the invite accepts the phone and the member carries it; nothing else is added', () => {
  const base = { name: 'Ana', email: 'ana@example.test', role: 'client' as const };
  assert.equal(inviteMemberSchema.safeParse({ ...base, phone: '9 1234 5678' }).success, true);
  assert.equal(inviteMemberSchema.safeParse({ ...base, phone: 'x'.repeat(41) }).success, false);
  const member = publicMember({
    id: 'm1',
    name: 'Ana',
    email: 'ana@example.test',
    role: 'client',
    status: 'active',
    hasAccount: true,
    customerCompanyId: 'c1',
    companyAccess: 'own',
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z',
    phone: '+56 9 1234 5678',
    phoneConfirmedAt: null,
  });
  assert.equal(member.phone, '+56 9 1234 5678');
  assert.equal(member.phoneConfirmedAt, null);
});

test('the phone is written only by the people it belongs to and by the team that invites them', () => {
  const route = readFileSync('app/api/contact-phone/route.ts', 'utf8');
  assert.match(route, /requireActiveClient\(await requireAccess\(request\)\)/);
  assert.match(route, /consumeRateLimit\(access, RATE_RULES\.ownContactPhone\)/);
  const server = readFileSync('lib/own-contact-phone.ts', 'utf8');
  assert.match(server, /WHERE id=\$3 AND "ownerId"=\$4 AND "organizationId"=\$5 AND role='client' AND status='active'/);
  assert.match(server, /"phoneConfirmedAt"=\$2/, 'confirming stamps when');
  const invite = readFileSync('app/api/members/route.ts', 'utf8');
  assert.match(invite, /data\.role === 'client' \? normalizeContactPhone\(data\.phone\) : null/);
  const imported = readFileSync('lib/member-import.ts', 'utf8');
  // F1: followed by the category, job title and area of the imported user.
  assert.match(imported, /"isTest",phone,"userTier","jobTitle","areaId"\)/);
  // Clients never receive the member list, so no client sees another person's phone.
  // F1: the list moved to lib/members.ts (listWorkspaceMembers); the route only calls it.
  const workspace = readFileSync('app/api/workspace/route.ts', 'utf8');
  assert.match(workspace, /listWorkspaceMembers\(access, database\)/);
  const members = readFileSync('lib/members.ts', 'utf8');
  assert.match(members, /if \(!\['owner', 'admin', 'agent'\]\.includes\(access\.role\)\) return \[\];/);
  const match = WORKSPACE_ROUTE_REGISTRY.find(item => item.pattern.test('contact-phone'));
  assert.equal(typeof (match?.handlers as Record<string, unknown>).PUT, 'function');
});
