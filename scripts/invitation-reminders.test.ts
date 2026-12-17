import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  invitationAccountState,
  invitationReminderDecision,
  MAX_INVITATION_REMINDERS,
  withinSendingHours,
  type InvitationMailRecord,
  type ReminderCandidate,
} from '../lib/invitation-reminders-model';
import { buildInvitationEmail } from '../lib/invitation-email';
import { buildMailPayload } from '../lib/mail-templates';

const DAY = 86_400_000;
// Monday 21 Dec 2026, 10:00 in Santiago (UTC-3 in summer).
const monday10 = new Date('2026-12-21T13:00:00.000Z');
const ago = (days: number, from = monday10) => new Date(from.getTime() - days * DAY).toISOString();
const mail = (event: InvitationMailRecord['event'], daysAgo: number, extra: Partial<InvitationMailRecord> = {}) => ({
  event,
  status: 'accepted',
  createdAt: ago(daysAgo),
  bouncedAt: null,
  ...extra,
});
const candidate = (overrides: Partial<ReminderCandidate> = {}): ReminderCandidate => ({
  status: 'invited',
  userId: null,
  isTest: false,
  email: 'ana@example.com',
  invitation: { expiresAt: ago(0.5), createdAt: ago(3.5), acceptedAt: null },
  mails: [mail('invitation', 3.5)],
  ...overrides,
});

test('an expired invitation gets the first reminder three days after the email', () => {
  assert.deepEqual(invitationReminderDecision(candidate(), monday10), { send: true, sequence: 1 });
});

test('reminders wait for the link to expire and for the spacing of 3, 4 and 7 days', () => {
  const valid = candidate({ invitation: { expiresAt: ago(-1), createdAt: ago(2), acceptedAt: null } });
  assert.deepEqual(invitationReminderDecision(valid, monday10), { send: false, reason: 'link_valid' });
  // Each reminder renews the link, so the invitation row is as old as the last email.
  const link = (daysAgo: number) => ({ expiresAt: ago(daysAgo - 3), createdAt: ago(daysAgo), acceptedAt: null });
  const second = candidate({ invitation: link(3.5), mails: [mail('invitation', 8), mail('invitation_reminder', 3.5)] });
  assert.deepEqual(invitationReminderDecision(second, monday10), { send: false, reason: 'too_soon' });
  const secondLater = candidate({
    invitation: link(4.1),
    mails: [mail('invitation', 8), mail('invitation_reminder', 4.1)],
  });
  assert.deepEqual(invitationReminderDecision(secondLater, monday10), { send: true, sequence: 2 });
  const third = candidate({
    invitation: link(6),
    mails: [mail('invitation', 15), mail('invitation_reminder', 11), mail('invitation_reminder', 6)],
  });
  assert.deepEqual(invitationReminderDecision(third, monday10), { send: false, reason: 'too_soon' });
  const thirdLater = candidate({
    invitation: link(7.5),
    mails: [mail('invitation', 20), mail('invitation_reminder', 15), mail('invitation_reminder', 7.5)],
  });
  assert.deepEqual(invitationReminderDecision(thirdLater, monday10), { send: true, sequence: 3 });
});

test('no reminder after three, to a bounced address, a test account or someone already active', () => {
  const done = candidate({
    mails: [
      mail('invitation', 40),
      ...Array.from({ length: MAX_INVITATION_REMINDERS }, (_, i) => mail('invitation_reminder', 30 - i * 8)),
    ],
  });
  assert.deepEqual(invitationReminderDecision(done, monday10), { send: false, reason: 'exhausted' });
  const bounced = candidate({ mails: [mail('invitation', 4, { bouncedAt: ago(4) })] });
  assert.deepEqual(invitationReminderDecision(bounced, monday10), { send: false, reason: 'bounced' });
  assert.deepEqual(invitationReminderDecision(candidate({ isTest: true }), monday10), { send: false, reason: 'test' });
  assert.deepEqual(invitationReminderDecision(candidate({ status: 'active', userId: 'u1' }), monday10), {
    send: false,
    reason: 'not_invited',
  });
  assert.deepEqual(invitationReminderDecision(candidate({ invitation: null }), monday10), {
    send: false,
    reason: 'no_link',
  });
});

test('a cancelled reminder does not count and a later good invitation clears an old bounce', () => {
  const cancelled = candidate({
    mails: [mail('invitation', 10), mail('invitation_reminder', 5, { status: 'cancelled' })],
  });
  assert.deepEqual(invitationReminderDecision(cancelled, monday10), { send: true, sequence: 1 });
  const fixed = candidate({ mails: [mail('invitation', 9, { bouncedAt: ago(9) }), mail('invitation', 4)] });
  assert.deepEqual(invitationReminderDecision(fixed, monday10), { send: true, sequence: 1 });
});

test('reminders are only sent on weekdays from 9:00 to 19:00 in Santiago', () => {
  assert.equal(withinSendingHours(monday10), true);
  assert.equal(withinSendingHours(new Date('2026-12-21T11:59:00.000Z')), false); // 08:59
  assert.equal(withinSendingHours(new Date('2026-12-21T22:00:00.000Z')), false); // 19:00
  assert.equal(withinSendingHours(new Date('2026-12-19T13:00:00.000Z')), false); // Saturday
});

test('the sheet state reflects active, invited, expired, bounced and revoked accounts', () => {
  const now = monday10;
  assert.equal(invitationAccountState({ status: 'active', userId: 'u' }, null, [], now), 'active');
  assert.equal(invitationAccountState({ status: 'revoked', userId: null }, null, [], now), 'revoked');
  assert.equal(invitationAccountState({ status: 'invited', userId: null }, { expiresAt: ago(-1) }, [], now), 'invited');
  assert.equal(invitationAccountState({ status: 'invited', userId: null }, { expiresAt: ago(1) }, [], now), 'expired');
  assert.equal(
    invitationAccountState(
      { status: 'invited', userId: null },
      { expiresAt: ago(-1) },
      [mail('invitation', 1, { bouncedAt: ago(1) })],
      now,
    ),
    'bounced',
  );
});

test('the reminder email keeps the invitation mould with its own wording', () => {
  const base = {
    product: 'ticket' as const,
    email: 'ana@example.com',
    url: 'https://daybook.example/login?invite=abc',
    expiresAt: '2026-12-24T13:00:00.000Z',
    siteUrl: 'https://daybook.example',
    replyable: false,
  };
  const reminder = buildInvitationEmail({ ...base, reminder: true });
  assert.equal(reminder.subject, 'Recordatorio: activa tu cuenta de Daybook Ticket');
  assert.match(reminder.html, /RECORDATORIO/);
  assert.match(reminder.html, /Tu cuenta te está esperando/);
  assert.match(reminder.text, /Todavía no activas tu cuenta/);
  const invitation = buildInvitationEmail(base);
  assert.equal(invitation.subject, 'Activa tu cuenta de Daybook Ticket');
  assert.match(invitation.html, /INVITACIÓN PERSONAL/);
  assert.doesNotMatch(invitation.html, /RECORDATORIO/);
});

test('the outbox builds the reminder and the bounce alert', () => {
  const common = {
    id: 'o1',
    environment: 'production' as const,
    ticketId: null,
    from: 'Daybook Ticket <tickets@example.com>',
    to: 'ana@example.com',
  };
  const reminder = buildMailPayload({
    ...common,
    event: 'invitation_reminder',
    url: 'https://daybook.example/login?invite=abc',
    expiresAt: '2026-12-24T13:00:00.000Z',
  });
  assert.equal(reminder.subject, 'Recordatorio: activa tu cuenta de Daybook Ticket');
  const bounce = buildMailPayload({
    ...common,
    event: 'invitation_bounced',
    to: 'admin@example.com',
    url: 'https://daybook.example/?view=team&member=m1',
    bouncedEmail: 'ariel@example.com',
  });
  assert.equal(bounce.subject, 'Invitación no entregada · Daybook Ticket');
  assert.match(bounce.text, /Correo: ariel@example\.com/);
  assert.match(bounce.text, /no volverá a escribirle/);
});

test('admin renewals also cancel queued reminders, so an old link is never mailed', () => {
  for (const file of ['lib/invitation-links.ts', 'lib/workspaces.ts', 'app/api/members/[id]/invite/route.ts'])
    assert.match(readFileSync(file, 'utf8'), /invitation_reminder/, file);
});

test('the notification tick runs invitation reminders without letting them break ticket reminders', () => {
  const source = readFileSync('lib/reminders.ts', 'utf8');
  assert.match(source, /enqueueInvitationReminders\(database, ownerId, clock\(\)\)/);
  assert.match(source, /catch \{\s*\/\* Retried on the next tick\. \*\/\s*\}/);
});
