import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildInvitationEmail,
  DAYBOOK_MARK_CID,
  DAYBOOK_MARK_PNG_BASE64,
  INVITATION_PRODUCTS,
  invitationExpiryText,
} from '../lib/invitation-email';
import { buildMailPayload } from '../lib/mail-templates';

const base = {
  product: 'ticket' as const,
  name: 'Ana Pérez Soto',
  email: 'ana.perez@gmail.com',
  url: 'https://daybook.example/login?invite=abc',
  expiresAt: '2026-12-05T21:30:00.000Z',
  siteUrl: 'https://daybook.example',
};

test('one mould for the family: Ticket and Parte Diario share the layout and change only their words', () => {
  const ticket = buildInvitationEmail(base);
  const parte = buildInvitationEmail({ ...base, product: 'parte-diario' });
  assert.equal(ticket.subject, 'Activa tu cuenta de Daybook Ticket');
  assert.equal(parte.subject, 'Activa tu cuenta de Daybook Parte Diario');
  assert.match(ticket.html, />TICKET</);
  assert.match(parte.html, />PARTE DIARIO</);
  for (const mail of [ticket, parte]) {
    assert.match(mail.html, /^<!doctype html>/);
    assert.match(mail.html, /cid:daybook-mark/);
    assert.match(mail.html, /Activar mi cuenta/);
    assert.match(mail.html, /href="https:\/\/daybook\.example\/login\?invite=abc"/);
    assert.match(mail.html, /v:roundrect/, 'Outlook gets a bulletproof button');
    assert.match(mail.html, /@media only screen and \(max-width:480px\)/);
    assert.doesNotMatch(mail.html, /<script|https?:[^"\s]+\.(?:png|jpg|gif)|fonts\.google/i);
    assert.match(mail.text, /^Hola Ana:\n/);
    assert.match(mail.text, /https:\/\/daybook\.example\/login\?invite=abc/);
    assert.match(mail.text, /Tu usuario: ana\.perez@gmail\.com/);
    assert.match(mail.text, /Vence: 5 de diciembre de 2026\D+18:30/);
    assert.match(mail.preheader, /Vence el 5 de diciembre de 2026/);
  }
  for (const product of Object.values(INVITATION_PRODUCTS)) assert.equal(product.steps.length, 3);
});

test('the symbol is the Daybook mark on graphite, carried inline and never fetched', () => {
  const png = Buffer.from(DAYBOOK_MARK_PNG_BASE64, 'base64');
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 96);
  assert.equal(png.readUInt32BE(20), 96);
  assert.equal(DAYBOOK_MARK_CID, 'daybook-mark');
});

test('names, workspace and links are escaped; only web links are accepted', () => {
  const mail = buildInvitationEmail({
    ...base,
    name: '<img src=x onerror=alert(1)>',
    organization: 'Obras "Sur" & <Norte>',
    url: 'https://daybook.example/login?invite=a&b="c"',
  });
  assert.doesNotMatch(mail.html, /<img src=x/);
  assert.match(mail.html, /Obras &quot;Sur&quot; &amp; &lt;Norte&gt; te dio acceso/);
  assert.match(mail.html, /invite=a&amp;b=%22c%22/);
  assert.throws(() => buildInvitationEmail({ ...base, url: 'javascript:alert(1)' }));
  assert.throws(() => buildInvitationEmail({ ...base, url: 'https://user:pass@daybook.example/' }));
  assert.throws(() => buildInvitationEmail({ ...base, expiresAt: 'mañana' }));
});

test('no name greets plainly, and a no-reply sender does not invite a reply', () => {
  const mail = buildInvitationEmail({ ...base, name: '  ', replyable: false });
  assert.match(mail.text, /^Hola:\n/);
  assert.match(mail.text, /Pide uno nuevo a quien te invitó/);
  assert.doesNotMatch(mail.text, /Responde este correo/);
  assert.match(buildInvitationEmail(base).text, /Responde este correo y te enviamos uno nuevo/);
  assert.match(invitationExpiryText(base.expiresAt), /^5 de diciembre de 2026\D+18:30$/);
});

test('the app invitation uses the family mould once the link expiry is known', () => {
  const input = {
    id: 'outbox-1',
    environment: 'qa' as const,
    event: 'invitation' as const,
    ticketId: null,
    from: 'QA <mail@example.test>',
    to: 'client@example.test',
    url: 'https://daybook-qa.example.test/login?invite=t',
  };
  const payload = buildMailPayload({ ...input, expiresAt: base.expiresAt, brandName: 'Constructora Uno' });
  assert.equal(payload.subject, 'Activa tu cuenta de Daybook Ticket');
  assert.match(payload.html!, /Constructora Uno te dio acceso a Daybook Ticket/);
  assert.match(payload.text, /Pide uno nuevo a quien te invitó/);
  assert.match(payload.text, /Después entra en: https:\/\/daybook-qa\.example\.test\//);
  assert.deepEqual(payload.attachments, [
    {
      filename: 'daybook.png',
      content: DAYBOOK_MARK_PNG_BASE64,
      content_type: 'image/png',
      content_id: 'daybook-mark',
    },
  ]);
  assert.deepEqual(payload.tags, [
    { name: 'app', value: 'daybook_ticket' },
    { name: 'environment', value: 'qa' },
    { name: 'outbox_id', value: 'outbox-1' },
  ]);
  // Without an expiry (older rows) the previous template stays.
  assert.equal(buildMailPayload(input).subject, 'Tu acceso a Daybook Ticket');
  assert.ok(readFileSync(new URL('../lib/invitation-email.ts', import.meta.url), 'utf8').startsWith('/**'));
});
