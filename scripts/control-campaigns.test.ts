import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCampaignMail,
  campaignInputSchema,
  optOutToken,
  planAudience,
  portalEnd,
  readOptOutToken,
  type AudienceMember,
} from '../lib/control-campaigns-model';

const person = (over: Partial<AudienceMember>): AudienceMember => ({
  id: 'x',
  name: 'Ana Rojas',
  email: 'ana@example.test',
  role: 'client',
  status: 'active',
  userId: 'u',
  isTest: false,
  customerCompanyId: 'c1',
  bounced: false,
  optedOut: false,
  ...over,
});

const people = [
  person({ id: 'client' }),
  person({ id: 'agent', role: 'agent', customerCompanyId: null }),
  person({ id: 'invited', status: 'invited', userId: null }),
  person({ id: 'bounced', status: 'invited', userId: null, bounced: true }),
  person({ id: 'test', isTest: true }),
  person({ id: 'revoked', status: 'revoked' }),
  person({ id: 'optout', optedOut: true }),
  person({ id: 'other', customerCompanyId: 'c2' }),
];

test('público: servicio llega a todos menos pruebas y revocadas; informativo respeta bajas', () => {
  const both = { mail: true, portal: true };
  const service = planAudience(people, { type: 'all' }, 'service', both);
  assert.deepEqual(service.members, ['client', 'agent', 'invited', 'optout', 'other']);
  assert.deepEqual(service.portal, ['client', 'agent', 'optout', 'other']);
  assert.deepEqual(
    service.excluded.map(e => [e.id, e.reason]),
    [
      ['bounced', 'bounced'],
      ['test', 'test'],
      ['revoked', 'revoked'],
    ],
  );
  const info = planAudience(people, { type: 'all' }, 'info', both);
  assert.ok(!info.members.includes('optout'));
  assert.deepEqual(planAudience(people, { type: 'team' }, 'service', both).members, ['agent']);
  assert.deepEqual(planAudience(people, { type: 'pending' }, 'service', both).members, ['invited']);
  assert.deepEqual(planAudience(people, { type: 'company', companyId: 'c2' }, 'service', both).members, ['other']);
  assert.deepEqual(planAudience(people, { type: 'pending' }, 'service', { mail: false, portal: true }).members, []);
});

test('entrada: canales, celular aún no, empresa obligatoria', () => {
  const base = {
    kind: 'service',
    subject: 'Asunto',
    body: 'Un mensaje largo.',
    shortText: 'Corto',
    audience: { type: 'all' },
    channels: { mail: true, portal: false, push: false },
  };
  assert.ok(campaignInputSchema.safeParse(base).success);
  assert.ok(!campaignInputSchema.safeParse({ ...base, channels: { mail: false, portal: false, push: false } }).success);
  assert.ok(!campaignInputSchema.safeParse({ ...base, channels: { mail: true, portal: false, push: true } }).success);
  assert.ok(!campaignInputSchema.safeParse({ ...base, audience: { type: 'company' } }).success);
  assert.ok(!campaignInputSchema.safeParse({ ...base, extra: 1 }).success);
});

test('baja: enlace firmado que no se puede alterar', () => {
  const token = optOutToken('secreto-de-prueba', 'owner-1', 'member-1');
  assert.deepEqual(readOptOutToken('secreto-de-prueba', token), { ownerId: 'owner-1', memberId: 'member-1' });
  assert.equal(readOptOutToken('otro-secreto', token), null);
  const forged = Buffer.from(JSON.stringify(['owner-2', 'member-1'])).toString('base64url') + '.' + token.split('.')[1];
  assert.equal(readOptOutToken('secreto-de-prueba', forged), null);
  assert.equal(readOptOutToken('', token), null);
  assert.equal(readOptOutToken('secreto-de-prueba', 'basura'), null);
});

test('correo: escapa el texto y solo el informativo lleva baja', () => {
  const info = buildCampaignMail({
    kind: 'info',
    subject: 'Hola',
    body: 'Uno <script>alert(1)</script>\n\nDos',
    name: 'Ana Rojas',
    brandName: 'Daybook Ticket',
    portalUrl: 'https://ticket.example.test/',
    optOutUrl: 'https://ticket.example.test/baja?t=abc',
  });
  assert.ok(!info.html.includes('<script>'));
  assert.match(info.html, /&lt;script&gt;/);
  assert.match(info.text, /^Hola Ana:/);
  assert.match(info.text, /baja\?t=abc/);
  const service = buildCampaignMail({
    ...info,
    kind: 'service',
    body: 'x',
    name: '',
    subject: 's',
    brandName: 'B',
    portalUrl: 'https://a.test/',
    optOutUrl: 'https://a.test/baja',
  });
  assert.ok(!service.text.includes('baja'));
  assert.match(service.text, /^Hola:/);
});

test('aviso del portal: una semana por defecto', () => {
  assert.equal(portalEnd({ scheduledAt: '2026-12-20T12:00:00.000Z' }), '2026-12-27T12:00:00.000Z');
  assert.equal(
    portalEnd({ scheduledAt: '2026-12-20T12:00:00.000Z', portalUntil: '2026-12-21T12:00:00Z' }),
    '2026-12-21T12:00:00.000Z',
  );
});
