import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { WorkspaceBrand } from '../lib/brand-identity';
import { contrast, normalizeBrand } from '../lib/brand-theme';
import { buildInvitationEmail } from '../lib/invitation-email';
import { loginBrand } from '../lib/login-brand';
import { COMPANY_LOGO_CID, MAIL_LOGO_MAX_BASE64, mailBrand, mailLogoSize } from '../lib/mail-brand';
import { buildMailPayload } from '../lib/mail-templates';
import { brandSettingsSchema } from '../lib/server';

// Marca por empresa, entrega 4: the company's identity in its emails and on its sign-in page.

const HASH = 'c'.repeat(64);
/** A 1×1 PNG: enough to be a picture for these tests (the upload path checks real ones). */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const corporate = (extra: Record<string, unknown> = {}) =>
  normalizeBrand({ style: 'corporate', color: '#0f6b4f', ...extra });
const withLogo = (extra: Record<string, unknown> = {}) =>
  corporate({ logo: { hash: HASH, width: 640, height: 160 }, ...extra });

test('only the corporate look changes the emails, and every colour it brings reads', () => {
  assert.equal(mailBrand({ name: 'Nortec', brand: normalizeBrand({ color: '#0f6b4f' }) }), null);
  assert.equal(mailBrand({ name: '  ', brand: corporate() }), null);
  for (const color of ['#0f6b4f', '#ea590d', '#f7e017', '#101010', '#ffffff', '#7c3aed', null])
    for (const bar of ['neutral', 'brand']) {
      const look = mailBrand({ name: 'Nortec', brand: corporate({ color, bar }) })!;
      const where = `${color} ${bar}`;
      for (const value of [look.headerBg, look.headerText, look.headerRule, look.accent, look.buttonBg])
        assert.match(value, /^#[0-9a-f]{6}$/, where);
      assert.ok(contrast(look.buttonBg, look.buttonText) >= 4.5, `button ${where}`);
      assert.ok(contrast(look.headerBg, look.headerText) >= 4.5, `header ${where}`);
      assert.ok(contrast('#ffffff', look.accent) >= 4.5, `accent ${where}`);
      assert.equal(look.headerBg === '#ffffff', bar === 'neutral' || color === '#ffffff', where);
    }
  // The name is one line, whatever was typed.
  assert.equal(mailBrand({ name: ' Nortec\r\nBcc: x@y.test ', brand: corporate() })!.name, 'Nortec Bcc: x@y.test');
});

test('the logo travels in the email only when the brand has one, it is a picture and it is small enough', () => {
  assert.deepEqual(mailLogoSize(640, 160), { width: 144, height: 36 });
  assert.deepEqual(mailLogoSize(64, 64), { width: 36, height: 36 });
  assert.deepEqual(mailLogoSize(900, 60), { width: 180, height: 12 });
  assert.deepEqual(mailLogoSize(40, 20), { width: 40, height: 20 }, 'never enlarged');

  const look = mailBrand({ name: 'Nortec', brand: withLogo({ showName: false }), logoBase64: PNG })!;
  assert.deepEqual(look.logo, { cid: COMPANY_LOGO_CID, base64: PNG, width: 144, height: 36 });
  assert.equal(look.showName, false);
  // No logo in the brand, no stored picture, something that is not base64, or too heavy: the name is written.
  for (const [brand, logoBase64] of [
    [corporate({ showName: false }), PNG],
    [withLogo({ showName: false }), null],
    [withLogo({ showName: false }), '<svg onload=alert(1)>'],
    [withLogo({ showName: false }), 'A'.repeat(MAIL_LOGO_MAX_BASE64 + 4)],
  ] as const) {
    const without = mailBrand({ name: 'Nortec', brand, logoBase64 })!;
    assert.equal(without.logo, null);
    assert.equal(without.showName, true);
  }
});

const mail = {
  id: '11111111-1111-4111-8111-111111111111',
  environment: 'qa' as const,
  ticketId: 42,
  from: 'Soporte <soporte@example.test>',
  to: 'ana@example.test',
  url: 'https://daybook.example/w/nortec?ticket=42',
  brandName: 'Nortec',
};

test('a corporate workspace’s notifications wear its name, colour and logo; Daybook shows only as the credit', () => {
  const look = mailBrand({ name: 'Nortec <b>& Cía</b>', brand: withLogo({ bar: 'brand' }), logoBase64: PNG })!;
  for (const event of ['agent_replied', 'ticket_assigned', 'reminder', 'satisfaction_requested'] as const) {
    const payload = buildMailPayload({ ...mail, event, brand: look });
    // (The test's own address is «daybook.example».)
    for (const body of [payload.html!, payload.text])
      assert.doesNotMatch(body.replaceAll('daybook.example', ''), /daybook/i, event);
    assert.match(payload.html!, /Nortec &lt;b&gt;&amp; Cía&lt;\/b&gt;/, 'the name is escaped');
    assert.doesNotMatch(payload.html!, /<b>&/);
    assert.match(payload.html!, /bgcolor="#0f6b4f"/);
    assert.match(payload.html!, new RegExp(`src="cid:${COMPANY_LOGO_CID}" width="144" height="36"`));
    assert.doesNotMatch(payload.html!, /#efc56e|#805a0e/, 'none of Daybook’s gold');
    assert.deepEqual(payload.attachments, [
      { filename: 'logo.png', content: PNG, content_type: 'image/png', content_id: COMPANY_LOGO_CID },
    ]);
    assert.match(payload.subject, /Nortec/);
  }
  // Without a logo nothing is attached, and the name stands in the header.
  const plain = buildMailPayload({
    ...mail,
    event: 'agent_replied',
    brand: mailBrand({ name: 'Nortec', brand: corporate() }),
  });
  assert.equal(plain.attachments, undefined);
  assert.doesNotMatch(plain.html!, /cid:/);
  assert.match(plain.html!, />Nortec<\/td>/);
  // The credit line is the administrator's choice.
  const credited = buildMailPayload({
    ...mail,
    event: 'agent_replied',
    brand: mailBrand({ name: 'Nortec', brand: corporate({ credit: true }) }),
  });
  assert.match(credited.html!, /Nortec<\/strong> · Con tecnología de Daybook Ticket/);
  assert.match(credited.text, /\nNortec · Con tecnología de Daybook Ticket$/);
});

test('without a corporate brand the notification is the family email, as before', () => {
  const family = buildMailPayload({ ...mail, event: 'agent_replied' });
  assert.deepEqual(buildMailPayload({ ...mail, event: 'agent_replied', brand: null }), family);
  assert.match(family.html!, /cid:daybook-brand-v2/);
  assert.match(family.html!, /#efc56e/);
  assert.match(family.html!, /TU SOPORTE, CONECTADO/);
  assert.match(family.html!, /<strong style="color:#45463f">Daybook Ticket<\/strong> · Un servicio Daybook/);
  assert.equal(family.attachments?.[0].content_id, 'daybook-brand-v2');
});

const invitation = {
  product: 'ticket' as const,
  name: 'Ana Pérez Soto',
  email: 'ana.perez@example.test',
  url: 'https://daybook.example/login?invite=abc',
  expiresAt: '2026-12-05T21:30:00.000Z',
  siteUrl: 'https://daybook.example',
  organization: 'Nortec',
  signature: 'Nortec',
  replyable: false,
};

test('the invitation of a corporate workspace is the company’s: its header, its words, its button', () => {
  const look = mailBrand({ name: 'Nortec', brand: withLogo({ bar: 'brand', showName: false }), logoBase64: PNG })!;
  for (const reminder of [false, true]) {
    const email = buildInvitationEmail({ ...invitation, reminder, brand: look });
    assert.equal(email.subject, reminder ? 'Recordatorio: activa tu cuenta en Nortec' : 'Activa tu cuenta en Nortec');
    for (const body of [email.html, email.text, email.subject, email.preheader])
      assert.doesNotMatch(body.replaceAll('daybook.example', ''), /daybook/i);
    assert.match(email.html, new RegExp(`src="cid:${COMPANY_LOGO_CID}" width="144" height="36" alt="Nortec"`));
    assert.doesNotMatch(email.html, /cid:daybook-mark/);
    assert.match(email.html, /fillcolor="#0f6b4f"/, 'Outlook’s button too');
    assert.doesNotMatch(email.html, /#edc879|#d99b27|#805a0e/, 'none of Daybook’s gold');
    assert.match(email.text, /Portal de soporte TI de Nortec$/m);
  }
  assert.match(
    buildInvitationEmail({ ...invitation, brand: look }).text,
    /^Nortec te dio acceso a su portal de soporte TI donde reportas fallas/m,
  );
  const credited = buildInvitationEmail({
    ...invitation,
    brand: mailBrand({ name: 'Nortec', brand: corporate({ credit: true }) }),
  });
  assert.match(credited.html, />Nortec<\/td>/, 'without a logo the header writes the name');
  assert.match(credited.text, /Portal de soporte TI de Nortec · Con tecnología de Daybook Ticket$/m);
  // Through the app's own sender: the company's logo replaces Daybook's mark as the attachment.
  const sent = buildMailPayload({ ...mail, event: 'invitation', expiresAt: invitation.expiresAt, brand: look });
  assert.equal(sent.subject, 'Activa tu cuenta en Nortec');
  assert.deepEqual(
    sent.attachments?.map(file => file.content_id),
    [COMPANY_LOGO_CID],
  );
  const family = buildMailPayload({ ...mail, event: 'invitation', expiresAt: invitation.expiresAt });
  assert.equal(family.subject, 'Activa tu cuenta de Daybook Ticket');
  assert.deepEqual(
    family.attachments?.map(file => file.content_id),
    ['daybook-mark'],
  );
});

const identity = (brand: Record<string, unknown>, extra: Partial<WorkspaceBrand> = {}): WorkspaceBrand => ({
  workspaceId: 'nortec',
  name: 'Nortec',
  brand: normalizeBrand(brand),
  logoBase64: null,
  ...extra,
});

test('the sign-in page shows a company to a stranger only when its administrator chose to', () => {
  assert.equal(normalizeBrand({}).login, false);
  assert.equal(normalizeBrand({ login: 'yes' }).login, false);
  assert.equal(brandSettingsSchema.safeParse({ color: null, login: true }).success, true);

  const shown = { style: 'corporate', color: '#0f6b4f', login: true };
  assert.equal(loginBrand(null, 'address'), null);
  assert.equal(loginBrand(identity({ ...shown, login: false }), 'address'), null, 'off by default');
  assert.equal(
    loginBrand(identity({ color: '#0f6b4f', login: true }), 'address'),
    null,
    'the family look stays Daybook',
  );
  assert.equal(
    loginBrand(identity(shown, { workspaceId: 'daybook' }), 'address'),
    null,
    'the shared entrance is nobody’s',
  );
  assert.deepEqual(loginBrand(identity({ ...shown, bar: 'brand', credit: true }), 'address'), {
    name: 'Nortec',
    color: '#0f6b4f',
    style: 'corporate',
    bar: 'brand',
    credit: true,
    showName: true,
    logo: null,
  });
});

test('an invitation link always opens on the inviting company’s look', () => {
  // Corporate, whatever the sign-in option says: the invited person already knows who invites.
  const invited = loginBrand(
    identity(
      { style: 'corporate', color: '#0f6b4f', showName: false, logo: { hash: HASH, width: 640, height: 160 } },
      { workspaceId: 'daybook', logoBase64: PNG },
    ),
    'invitation',
  )!;
  assert.equal(invited.style, 'corporate');
  assert.deepEqual(invited.logo, { src: `data:image/png;base64,${PNG}`, width: 640, height: 160 });
  assert.equal(invited.showName, false);
  // A stored value that is not base64 never becomes an address on the page.
  const broken = loginBrand(
    identity(
      { style: 'corporate', showName: false, logo: { hash: HASH, width: 640, height: 160 } },
      { logoBase64: '"><script>' },
    ),
    'invitation',
  )!;
  assert.equal(broken.logo, null);
  assert.equal(broken.showName, true);
  // The family look brings its colour and nothing else; without one the page is Daybook's.
  assert.deepEqual(loginBrand(identity({ color: '#1d4ed8' }), 'invitation'), {
    name: 'Nortec',
    color: '#1d4ed8',
    style: 'daybook',
    bar: 'neutral',
    credit: false,
    showName: true,
    logo: null,
  });
  assert.equal(loginBrand(identity({}), 'invitation'), null);
});

test('the sign-in page reads the brand through the two guarded doors and paints the corporate look itself', async () => {
  const page = await readFile('app/login/page.tsx', 'utf8');
  assert.match(page, /loginCompany\(database, \{ via: 'invitation', ownerId: invitation\.ownerId \}\)/);
  assert.match(page, /loginCompany\(database, \{ via: 'address', workspaceId: workspaceIdFromPath\(returnTo\) \}\)/);
  // The logo is read only after the decision (scripts/marca-ingreso-logo.test.ts): nothing else reads it here.
  assert.doesNotMatch(page, /workspaceBrandBy|workspaceLogos/);
  const form = await readFile('app/login/login-form.tsx', 'utf8');
  assert.match(form, /data-brand-style=\{corporate \? 'corporate' : undefined\}/);
  assert.match(form, /\{!corporate && <ServiceCounterBackdrop \/>\}/);
  // The rules live with the rest of the corporate look, behind its attribute (login.css only uses shared tokens).
  const css = await readFile('app/brand-corporate.css', 'utf8');
  assert.match(
    css,
    /\[data-brand-style='corporate'\]\.auth-shell \.auth-topbar \{[^}]*background: var\(--company-bar-bg\)/,
  );
  assert.doesNotMatch(await readFile('app/login/login.css', 'utf8'), /company-|data-brand-style/);
  // Password resets belong to the person's one identity: they never take a workspace's look.
  const sender = await readFile('lib/mail.ts', 'utf8');
  assert.match(sender, /brand && row\.event !== 'password_reset' \? \{ brand \} : \{\}/);
});
